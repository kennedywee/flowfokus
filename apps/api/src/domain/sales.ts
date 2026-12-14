import { and, asc, eq, gt, isNull } from 'drizzle-orm'
import type { AppDb } from '../db/client.ts'
import {
  benefitGrants,
  bookings,
  checkouts,
  entitlements,
  entitlementUsages,
  fulfillments,
  locations,
  members,
  membershipPeriods,
  memberships,
  occurrences,
  organizations,
  payments,
  prices,
  productBenefits,
  products,
  productVariants,
  programs,
  refunds,
  saleLineItems,
  sales,
} from '../db/schema.ts'
import type { MemberRow, OrganizationRow } from '../env.ts'
import { ApiError } from '../http/errors.ts'
import { assertSameFingerprint, requestFingerprint } from '../http/idempotency.ts'
import { cancelBookingRecord, countFillingBookings, releaseExpiredHoldForMember } from './bookings.ts'
import {
  parseAttendees,
  parseLineTerms,
  parseStringArray,
  type StoredAttendee,
  type StoredLineTerms,
  toBenefitKind,
  toProductKind,
  toProgramKind,
} from './serializers.ts'

const MAX_LINES = 20
const MAX_ATTENDEES = 10

export async function takeSaleNumber(
  db: AppDb,
  organizationId: string,
  nowIso: string,
): Promise<{ sequence: number; number: string }> {
  const rows = await db.select().from(organizations).where(eq(organizations.id, organizationId)).limit(1)
  const org = rows[0]
  if (!org) throw new ApiError(404, 'not_found', 'The organization was not found.')
  const sequence = org.nextSaleNumber
  const number = `${org.saleNumberPrefix}${sequence}${org.saleNumberSuffix}`
  await db
    .update(organizations)
    .set({ nextSaleNumber: sequence + 1, updatedAt: nowIso })
    .where(eq(organizations.id, organizationId))
  return { sequence, number }
}

export async function resolveTicketOccurrence(
  db: AppDb,
  organizationId: string,
  productKind: string,
  variantId: string,
  occurrenceId: string | null,
  nowIso: string,
): Promise<typeof occurrences.$inferSelect | null> {
  if (productKind !== 'ticket') {
    if (occurrenceId) throw new ApiError(422, 'occurrence_required', 'Only a ticket is sold for a time.')
    return null
  }
  if (!occurrenceId) {
    throw new ApiError(422, 'occurrence_required', 'Choose the time this ticket is for.')
  }

  const rows = await db
    .select({ occurrence: occurrences, program: programs })
    .from(occurrences)
    .innerJoin(programs, and(eq(programs.id, occurrences.programId), eq(programs.organizationId, organizationId)))
    .where(and(eq(occurrences.organizationId, organizationId), eq(occurrences.id, occurrenceId)))
    .limit(1)
  const match = rows[0]
  if (!match) throw new ApiError(422, 'occurrence_required', 'That time was not found.')

  const variantBenefits = await db
    .select()
    .from(productBenefits)
    .where(and(eq(productBenefits.organizationId, organizationId), eq(productBenefits.variantId, variantId)))

  const covers = variantBenefits.some((b) => {
    if (b.kind !== 'program_access') return false
    const ids = parseStringArray(b.programIds)
    if (ids.length > 0) return ids.includes(match.program.id)
    if (b.programKind !== null) return b.programKind === match.program.kind
    return true
  })
  if (variantBenefits.length > 0 && !covers) {
    throw new ApiError(422, 'occurrence_required', `This ticket is not for ${match.program.name}.`)
  }
  if (match.occurrence.cancelledAt !== null) {
    throw new ApiError(422, 'occurrence_unavailable', 'That time was cancelled.')
  }
  if (match.occurrence.endsAt <= nowIso) {
    throw new ApiError(422, 'occurrence_unavailable', 'That time has already ended.')
  }
  return match.occurrence
}

export function buildAttendeeEntries(
  buyer: MemberRow,
  quantity: number,
  rawEntries: unknown,
  allowOtherMembers: boolean,
): StoredAttendee[] {
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_ATTENDEES) {
    throw new ApiError(422, 'attendees_invalid', `Choose from 1 to ${MAX_ATTENDEES} spots.`)
  }
  if (rawEntries === undefined || rawEntries === null) {
    if (quantity === 1) return [{ member_id: buyer.id }]
    throw new ApiError(422, 'attendees_invalid', 'Name who comes to each spot.')
  }
  if (!Array.isArray(rawEntries) || rawEntries.length !== quantity) {
    throw new ApiError(422, 'attendees_invalid', `List ${quantity} attendee(s) for ${quantity} spot(s).`)
  }

  const seenMembers = new Set<string>()
  const result: StoredAttendee[] = []
  for (const raw of rawEntries) {
    if (typeof raw !== 'object' || raw === null) {
      throw new ApiError(422, 'attendees_invalid', 'Each attendee must be an object.')
    }
    const item = raw as Record<string, unknown>
    if (item.self === true) {
      if (seenMembers.has(buyer.id)) {
        throw new ApiError(422, 'attendees_invalid', 'Each member can take only one spot.')
      }
      seenMembers.add(buyer.id)
      result.push({ member_id: buyer.id })
    } else if (typeof item.member_id === 'string' && item.member_id.trim()) {
      if (!allowOtherMembers && item.member_id.trim() !== buyer.id) {
        throw new ApiError(422, 'attendees_invalid', 'Online buyers can name only themselves and guests.')
      }
      const mid = item.member_id.trim()
      if (seenMembers.has(mid)) {
        throw new ApiError(422, 'attendees_invalid', 'Each member can take only one spot.')
      }
      seenMembers.add(mid)
      result.push({ member_id: mid })
    } else {
      const guestName = typeof item.guest_name === 'string' ? item.guest_name.trim() : ''
      const guestEmail =
        typeof item.guest_email === 'string' && item.guest_email.trim() ? item.guest_email.trim() : null
      if (!guestName) {
        throw new ApiError(422, 'attendees_invalid', 'Each guest needs a name.')
      }
      result.push({ guest_name: guestName, guest_email: guestEmail })
    }
  }
  return result
}

export async function snapshotPriceLine(
  db: AppDb,
  organizationId: string,
  priceRow: typeof prices.$inferSelect,
  productRow: typeof products.$inferSelect,
  variantRow: typeof productVariants.$inferSelect,
  quantity: number,
): Promise<{
  priceId: string
  productId: string
  variantId: string
  productName: string
  variantName: string | null
  priceLabel: string
  quantity: number
  unitAmountMinor: number
  totalMinor: number
  currency: string
  terms: StoredLineTerms
}> {
  const benefitRows = await db
    .select()
    .from(productBenefits)
    .where(and(eq(productBenefits.organizationId, organizationId), eq(productBenefits.variantId, variantRow.id)))
    .orderBy(asc(productBenefits.createdAt))

  const terms: StoredLineTerms = {
    kind: toProductKind(productRow.kind),
    duration_days: priceRow.durationDays,
    benefits: benefitRows.map((b) => ({
      kind: toBenefitKind(b.kind),
      name: b.name,
      usage_limit: b.usageLimit,
      location_id: b.locationId,
      program_ids: parseStringArray(b.programIds),
      program_kind: toProgramKind(b.programKind),
    })),
  }

  return {
    priceId: priceRow.id,
    productId: productRow.id,
    variantId: variantRow.id,
    productName: productRow.name,
    variantName: variantRow.name,
    priceLabel: priceRow.label,
    quantity,
    unitAmountMinor: priceRow.amountMinor,
    totalMinor: priceRow.amountMinor * quantity,
    currency: priceRow.currency,
    terms,
  }
}

export async function recordDeskSale(
  db: AppDb,
  organization: OrganizationRow,
  actorUserId: string,
  idempotencyKey: string,
  input: {
    memberId: string
    locationId: string
    priceId?: string | null
    lines?: { price_id: string; quantity?: number }[] | null
    occurrenceId?: string | null
    quantity?: number
    attendees?: unknown
  },
  nowIso: string,
): Promise<{ saleId: string; created: boolean }> {
  const requested =
    input.lines !== undefined && input.lines !== null
      ? input.lines.map((l) => ({ price_id: l.price_id, quantity: l.quantity ?? 1 }))
      : [{ price_id: input.priceId ?? '', quantity: input.quantity ?? 1 }]

  const fp = await requestFingerprint({
    member_id: input.memberId,
    location_id: input.locationId,
    requested,
    occurrence_id: input.occurrenceId ?? null,
    attendees: input.attendees ?? null,
  })

  const existing = await db
    .select()
    .from(sales)
    .where(and(eq(sales.organizationId, organization.id), eq(sales.idempotencyKey, idempotencyKey)))
    .limit(1)
  if (existing[0]) {
    assertSameFingerprint(existing[0].requestFingerprint, fp)
    return { saleId: existing[0].id, created: false }
  }

  const [memberRows, locationRows] = await Promise.all([
    db
      .select()
      .from(members)
      .where(and(eq(members.organizationId, organization.id), eq(members.id, input.memberId)))
      .limit(1),
    db
      .select()
      .from(locations)
      .where(and(eq(locations.organizationId, organization.id), eq(locations.id, input.locationId)))
      .limit(1),
  ])

  const errors: Record<string, string[]> = {}
  if (!memberRows[0]) errors.member_id = ['was not found']
  if (!locationRows[0]) errors.location_id = ['was not found']
  if (requested.length === 0) errors.lines = ['must include a product']
  if (requested.length > MAX_LINES) errors.lines = [`can hold up to ${MAX_LINES} products`]
  if (Object.keys(errors).length > 0) {
    throw new ApiError(422, 'validation_failed', 'Sale is invalid.', errors)
  }

  const member = memberRows[0]!
  const seenPrices = new Set<string>()
  const resolvedLines: Awaited<ReturnType<typeof snapshotPriceLine>>[] = []

  for (const req of requested) {
    if (seenPrices.has(req.price_id)) {
      throw new ApiError(422, 'validation_failed', 'Sale is invalid.', {
        lines: ['list each price once. Change its quantity instead.'],
      })
    }
    seenPrices.add(req.price_id)

    const priceRows = await db
      .select({ price: prices, product: products, variant: productVariants })
      .from(prices)
      .innerJoin(products, and(eq(products.id, prices.productId), eq(products.organizationId, organization.id)))
      .innerJoin(
        productVariants,
        and(eq(productVariants.id, prices.variantId), eq(productVariants.organizationId, organization.id)),
      )
      .where(and(eq(prices.organizationId, organization.id), eq(prices.id, req.price_id)))
      .limit(1)

    const match = priceRows[0]
    if (!match) {
      throw new ApiError(422, 'validation_failed', 'Sale is invalid.', {
        [input.lines ? 'lines' : 'price_id']: ['was not found'],
      })
    }
    if (!match.price.available || match.price.archivedAt !== null || match.variant.archivedAt !== null) {
      throw new ApiError(422, 'price_unavailable', 'This price is archived or not available for new sales.')
    }
    if (!Number.isInteger(req.quantity) || req.quantity < 1 || req.quantity > MAX_ATTENDEES) {
      throw new ApiError(422, 'validation_failed', 'Sale is invalid.', {
        lines: [`quantity must be between 1 and ${MAX_ATTENDEES}`],
      })
    }
    if (req.quantity > 1 && match.product.kind === 'membership') {
      throw new ApiError(422, 'validation_failed', 'Sale is invalid.', {
        lines: ['quantity must be 1 for a membership'],
      })
    }
    resolvedLines.push(
      await snapshotPriceLine(db, organization.id, match.price, match.product, match.variant, req.quantity),
    )
  }

  const membershipCount = resolvedLines.filter((l) => l.terms.kind === 'membership').length
  if (membershipCount > 1) {
    throw new ApiError(422, 'validation_failed', 'Sale is invalid.', { lines: ['can hold one membership'] })
  }
  const hasTicket = resolvedLines.some((l) => l.terms.kind === 'ticket')
  if (resolvedLines.length > 1 && hasTicket) {
    throw new ApiError(422, 'validation_failed', 'Sale is invalid.', { lines: ['can hold a ticket only on its own'] })
  }

  const firstLine = resolvedLines[0]!
  const occurrence =
    resolvedLines.length === 1
      ? await resolveTicketOccurrence(
          db,
          organization.id,
          firstLine.terms.kind,
          firstLine.variantId,
          input.occurrenceId ?? null,
          nowIso,
        )
      : input.occurrenceId
        ? (() => {
            throw new ApiError(422, 'occurrence_required', 'Only a ticket is sold for a time.')
          })()
        : null

  let attendeeList: StoredAttendee[] = []
  if (occurrence) {
    attendeeList = buildAttendeeEntries(member, firstLine.quantity, input.attendees, true)
  } else if (input.attendees !== undefined && input.attendees !== null) {
    throw new ApiError(422, 'attendees_invalid', 'Only a ticket names who comes to each spot.')
  }

  const totalMinor = resolvedLines.reduce((sum, l) => sum + l.totalMinor, 0)
  const { sequence, number } = await takeSaleNumber(db, organization.id, nowIso)
  const saleId = crypto.randomUUID()

  await db.insert(sales).values({
    id: saleId,
    organizationId: organization.id,
    memberId: member.id,
    locationId: input.locationId,
    createdByUserId: actorUserId,
    currency: firstLine.currency,
    totalMinor,
    paidMinor: 0,
    refundedMinor: 0,
    purchasedAt: nowIso,
    idempotencyKey,
    requestFingerprint: fp,
    channel: 'desk',
    occurrenceId: occurrence?.id ?? null,
    attendees: JSON.stringify(attendeeList),
    numberSequence: sequence,
    number,
    createdAt: nowIso,
    updatedAt: nowIso,
  })

  for (const line of resolvedLines) {
    await db.insert(saleLineItems).values({
      id: crypto.randomUUID(),
      organizationId: organization.id,
      saleId,
      priceId: line.priceId,
      productId: line.productId,
      variantId: line.variantId,
      productName: line.productName,
      variantName: line.variantName,
      priceLabel: line.priceLabel,
      quantity: line.quantity,
      unitAmountMinor: line.unitAmountMinor,
      totalMinor: line.totalMinor,
      currency: line.currency,
      terms: JSON.stringify(line.terms),
      createdAt: nowIso,
      updatedAt: nowIso,
    })
  }

  return { saleId, created: true }
}

export async function recordRenewalSale(
  db: AppDb,
  organization: OrganizationRow,
  actorUserId: string,
  idempotencyKey: string,
  memberId: string,
  locationId: string,
  nowIso: string,
): Promise<{ saleId: string; created: boolean }> {
  const fp = await requestFingerprint({ renewal: true, member_id: memberId, location_id: locationId })
  const existing = await db
    .select()
    .from(sales)
    .where(and(eq(sales.organizationId, organization.id), eq(sales.idempotencyKey, idempotencyKey)))
    .limit(1)
  if (existing[0]) {
    assertSameFingerprint(existing[0].requestFingerprint, fp)
    return { saleId: existing[0].id, created: false }
  }

  const [memberRows, locationRows] = await Promise.all([
    db.select().from(members).where(and(eq(members.organizationId, organization.id), eq(members.id, memberId))).limit(1),
    db.select().from(locations).where(and(eq(locations.organizationId, organization.id), eq(locations.id, locationId))).limit(1),
  ])
  const errors: Record<string, string[]> = {}
  if (!memberRows[0]) errors.member_id = ['was not found']
  if (!locationRows[0]) errors.location_id = ['was not found']
  if (Object.keys(errors).length > 0) {
    throw new ApiError(422, 'validation_failed', 'Sale is invalid.', errors)
  }

  const membershipRows = await db
    .select()
    .from(memberships)
    .where(and(eq(memberships.organizationId, organization.id), eq(memberships.memberId, memberId)))
    .limit(1)
  const membership = membershipRows[0]
  if (!membership) {
    throw new ApiError(422, 'renewal_unavailable', 'This member has no fulfilled membership to renew. Sell a new membership instead.')
  }

  const periodRows = await db
    .select({ period: membershipPeriods, lineItem: saleLineItems })
    .from(membershipPeriods)
    .innerJoin(
      fulfillments,
      and(eq(fulfillments.id, membershipPeriods.fulfillmentId), eq(fulfillments.organizationId, organization.id)),
    )
    .innerJoin(
      saleLineItems,
      and(eq(saleLineItems.id, fulfillments.saleLineItemId), eq(saleLineItems.organizationId, organization.id)),
    )
    .where(
      and(
        eq(membershipPeriods.organizationId, organization.id),
        eq(membershipPeriods.membershipId, membership.id),
        isNull(membershipPeriods.revokedAt),
      ),
    )

  const latest = periodRows.sort((a, b) => (a.period.endsAt > b.period.endsAt ? -1 : 1))[0]
  if (!latest) {
    throw new ApiError(422, 'renewal_unavailable', 'This member has no fulfilled membership to renew. Sell a new membership instead.')
  }

  const agreed = latest.lineItem
  const { sequence, number } = await takeSaleNumber(db, organization.id, nowIso)
  const saleId = crypto.randomUUID()

  await db.insert(sales).values({
    id: saleId,
    organizationId: organization.id,
    memberId,
    locationId,
    createdByUserId: actorUserId,
    currency: agreed.currency,
    totalMinor: agreed.totalMinor,
    paidMinor: 0,
    refundedMinor: 0,
    purchasedAt: nowIso,
    idempotencyKey,
    requestFingerprint: fp,
    renewsLineItemId: agreed.id,
    channel: 'desk',
    attendees: '[]',
    numberSequence: sequence,
    number,
    createdAt: nowIso,
    updatedAt: nowIso,
  })

  await db.insert(saleLineItems).values({
    id: crypto.randomUUID(),
    organizationId: organization.id,
    saleId,
    priceId: agreed.priceId,
    productId: agreed.productId,
    variantId: agreed.variantId,
    productName: agreed.productName,
    variantName: agreed.variantName,
    priceLabel: agreed.priceLabel,
    quantity: agreed.quantity,
    unitAmountMinor: agreed.unitAmountMinor,
    totalMinor: agreed.totalMinor,
    currency: agreed.currency,
    terms: agreed.terms,
    createdAt: nowIso,
    updatedAt: nowIso,
  })

  return { saleId, created: true }
}

export async function recordSalePayment(
  db: AppDb,
  organizationId: string,
  saleId: string,
  actorUserId: string,
  idempotencyKey: string,
  input: { amountMinor: unknown; method: unknown; reference?: unknown },
  nowIso: string,
): Promise<{ created: boolean }> {
  const saleRows = await db
    .select()
    .from(sales)
    .where(and(eq(sales.organizationId, organizationId), eq(sales.id, saleId)))
    .limit(1)
  const sale = saleRows[0]
  if (!sale) throw new ApiError(404, 'not_found', 'The record was not found.')

  const reference = typeof input.reference === 'string' && input.reference.trim() ? input.reference.trim() : null
  const fp = await requestFingerprint({
    sale_id: sale.id,
    amount_minor: input.amountMinor,
    method: input.method,
    reference,
  })

  const existing = await db
    .select()
    .from(payments)
    .where(and(eq(payments.organizationId, organizationId), eq(payments.idempotencyKey, idempotencyKey)))
    .limit(1)
  if (existing[0]) {
    assertSameFingerprint(existing[0].requestFingerprint, fp)
    return { created: false }
  }

  if (sale.voidedAt !== null) {
    throw new ApiError(422, 'sale_voided', 'This sale is void. Record a new sale instead.')
  }

  const errors: Record<string, string[]> = {}
  const amount = input.amountMinor
  const method = input.method
  if (typeof amount !== 'number' || !Number.isInteger(amount) || amount <= 0) {
    errors.amount_minor = ['must be greater than 0']
  }
  if (method !== 'cash' && method !== 'bank_transfer') {
    errors.method = ['must be cash or bank_transfer']
  }
  if (Object.keys(errors).length > 0) {
    throw new ApiError(422, 'validation_failed', 'Payment is invalid.', errors)
  }

  const balance = sale.totalMinor - sale.paidMinor
  if ((amount as number) > balance) {
    throw new ApiError(422, 'overpayment', `Payment of ${amount as number} exceeds the balance of ${balance}.`)
  }

  await db.insert(payments).values({
    id: crypto.randomUUID(),
    organizationId,
    saleId: sale.id,
    recordedByUserId: actorUserId,
    amountMinor: amount as number,
    currency: sale.currency,
    paymentMethod: method as string,
    reference,
    receivedAt: nowIso,
    idempotencyKey,
    requestFingerprint: fp,
    createdAt: nowIso,
    updatedAt: nowIso,
  })

  await db
    .update(sales)
    .set({ paidMinor: sale.paidMinor + (amount as number), updatedAt: nowIso })
    .where(eq(sales.id, sale.id))

  return { created: true }
}

export async function recordSaleRefund(
  db: AppDb,
  organizationId: string,
  saleId: string,
  actorUserId: string,
  idempotencyKey: string,
  input: { paymentId: unknown; amountMinor: unknown; reason: unknown },
  nowIso: string,
): Promise<{ created: boolean }> {
  const saleRows = await db
    .select()
    .from(sales)
    .where(and(eq(sales.organizationId, organizationId), eq(sales.id, saleId)))
    .limit(1)
  const sale = saleRows[0]
  if (!sale) throw new ApiError(404, 'not_found', 'The record was not found.')

  const fp = await requestFingerprint({
    sale_id: sale.id,
    payment_id: input.paymentId,
    amount_minor: input.amountMinor,
    reason: input.reason,
  })
  const existing = await db
    .select()
    .from(refunds)
    .where(and(eq(refunds.organizationId, organizationId), eq(refunds.idempotencyKey, idempotencyKey)))
    .limit(1)
  if (existing[0]) {
    assertSameFingerprint(existing[0].requestFingerprint, fp)
    return { created: false }
  }

  if (sale.voidedAt !== null) {
    throw new ApiError(422, 'sale_voided', 'This sale is void. Record a new sale instead.')
  }

  const paymentId = typeof input.paymentId === 'string' ? input.paymentId : ''
  const amount = input.amountMinor
  const reason = typeof input.reason === 'string' ? input.reason.trim() : ''
  const errors: Record<string, string[]> = {}
  if (typeof amount !== 'number' || !Number.isInteger(amount) || amount <= 0) {
    errors.amount_minor = ['must be greater than 0']
  }
  if (!reason) errors.reason = ["can't be blank"]

  const paymentRows = paymentId
    ? await db
        .select()
        .from(payments)
        .where(
          and(eq(payments.organizationId, organizationId), eq(payments.saleId, sale.id), eq(payments.id, paymentId)),
        )
        .limit(1)
    : []
  const payment = paymentRows[0]
  if (!payment) errors.payment_id = ['was not found']

  if (Object.keys(errors).length > 0) {
    throw new ApiError(422, 'validation_failed', 'Refund is invalid.', errors)
  }

  const existingRefunds = await db
    .select({ amountMinor: refunds.amountMinor })
    .from(refunds)
    .where(and(eq(refunds.organizationId, organizationId), eq(refunds.paymentId, payment!.id)))
  const refundedSoFar = existingRefunds.reduce((sum, r) => sum + r.amountMinor, 0)
  const refundable = payment!.amountMinor - refundedSoFar
  if ((amount as number) > refundable) {
    throw new ApiError(
      422,
      'refund_exceeds_payment',
      `Refund of ${amount as number} exceeds the refundable amount of ${refundable}.`,
    )
  }

  await db.insert(refunds).values({
    id: crypto.randomUUID(),
    organizationId,
    saleId: sale.id,
    paymentId: payment!.id,
    recordedByUserId: actorUserId,
    amountMinor: amount as number,
    currency: sale.currency,
    reason,
    refundedAt: nowIso,
    idempotencyKey,
    requestFingerprint: fp,
    createdAt: nowIso,
    updatedAt: nowIso,
  })

  await db
    .update(sales)
    .set({ refundedMinor: sale.refundedMinor + (amount as number), updatedAt: nowIso })
    .where(eq(sales.id, sale.id))

  return { created: true }
}

export async function fulfillSaleItems(
  db: AppDb,
  organizationId: string,
  saleId: string,
  options: {
    actorUserId: string | null
    earlyReason: string | null
    lineItemIds: string[] | null
    nowIso: string
  },
): Promise<{ created: boolean }> {
  const saleRows = await db
    .select()
    .from(sales)
    .where(and(eq(sales.organizationId, organizationId), eq(sales.id, saleId)))
    .limit(1)
  const sale = saleRows[0]
  if (!sale) throw new ApiError(404, 'not_found', 'The record was not found.')

  const allLines = await db
    .select()
    .from(saleLineItems)
    .where(and(eq(saleLineItems.organizationId, organizationId), eq(saleLineItems.saleId, sale.id)))
    .orderBy(asc(saleLineItems.createdAt), asc(saleLineItems.id))

  const chosen = options.lineItemIds
    ? allLines.filter((line) => options.lineItemIds!.includes(line.id))
    : allLines
  if (options.lineItemIds && chosen.length !== new Set(options.lineItemIds).size) {
    throw new ApiError(404, 'not_found', 'A chosen item is not on this sale.')
  }

  let anyCreated = false
  for (const line of chosen) {
    const existingFulfillment = await db
      .select()
      .from(fulfillments)
      .where(eq(fulfillments.saleLineItemId, line.id))
      .limit(1)
    if (existingFulfillment[0]) continue

    if (sale.voidedAt !== null) {
      throw new ApiError(422, 'sale_voided', 'This sale is void. Record a new sale instead.')
    }
    const balance = sale.totalMinor - sale.paidMinor
    const earlyReason = balance > 0 ? options.earlyReason?.trim() || null : null
    if (balance > 0 && !earlyReason) {
      throw new ApiError(422, 'sale_not_paid', `The sale has an unpaid balance of ${balance}. Record full payment first.`)
    }

    const terms = parseLineTerms(line.terms)
    const fulfillmentId = crypto.randomUUID()
    let membershipId: string | null = null
    let membershipPeriodId: string | null = null
    let grantStartsAt = sale.purchasedAt
    let grantEndsAt = new Date(Date.parse(sale.purchasedAt) + (terms.duration_days ?? 30) * 86_400_000).toISOString()
    let occurrenceId: string | null = null

    if (terms.kind === 'membership') {
      let membershipRows = await db
        .select()
        .from(memberships)
        .where(and(eq(memberships.organizationId, organizationId), eq(memberships.memberId, sale.memberId)))
        .limit(1)
      if (!membershipRows[0]) {
        const newMembershipId = crypto.randomUUID()
        await db.insert(memberships).values({
          id: newMembershipId,
          organizationId,
          memberId: sale.memberId,
          createdAt: options.nowIso,
          updatedAt: options.nowIso,
        })
        membershipRows = await db.select().from(memberships).where(eq(memberships.id, newMembershipId)).limit(1)
      }
      membershipId = membershipRows[0]!.id

      const existingPeriods = await db
        .select()
        .from(membershipPeriods)
        .where(
          and(
            eq(membershipPeriods.organizationId, organizationId),
            eq(membershipPeriods.membershipId, membershipId),
            isNull(membershipPeriods.revokedAt),
          ),
        )
      const maxEnd = existingPeriods.reduce<string | null>(
        (max, p) => (max === null || p.endsAt > max ? p.endsAt : max),
        null,
      )
      grantStartsAt = maxEnd && maxEnd > sale.purchasedAt ? maxEnd : sale.purchasedAt
      grantEndsAt = new Date(Date.parse(grantStartsAt) + (terms.duration_days ?? 30) * 86_400_000).toISOString()

      await db.insert(fulfillments).values({
        id: fulfillmentId,
        organizationId,
        saleLineItemId: line.id,
        memberId: sale.memberId,
        membershipId,
        fulfilledByUserId: options.actorUserId,
        fulfilledAt: options.nowIso,
        earlyReason,
        unpaidMinor: balance,
        createdAt: options.nowIso,
        updatedAt: options.nowIso,
      })

      membershipPeriodId = crypto.randomUUID()
      await db.insert(membershipPeriods).values({
        id: membershipPeriodId,
        organizationId,
        membershipId,
        fulfillmentId,
        startsAt: grantStartsAt,
        endsAt: grantEndsAt,
        createdAt: options.nowIso,
        updatedAt: options.nowIso,
      })
    } else if (terms.kind === 'ticket') {
      if (!sale.occurrenceId) throw new ApiError(422, 'occurrence_required', 'Choose the time this ticket is for.')
      const occRows = await db
        .select()
        .from(occurrences)
        .where(and(eq(occurrences.organizationId, organizationId), eq(occurrences.id, sale.occurrenceId)))
        .limit(1)
      const occ = occRows[0]
      if (!occ) throw new ApiError(404, 'not_found', 'The record was not found.')
      if (occ.cancelledAt !== null) throw new ApiError(422, 'occurrence_unavailable', 'This time was cancelled.')
      if (occ.endsAt <= options.nowIso) throw new ApiError(422, 'occurrence_unavailable', 'This time has already ended.')

      occurrenceId = occ.id
      grantStartsAt = sale.purchasedAt < occ.startsAt ? sale.purchasedAt : occ.startsAt
      grantEndsAt = occ.endsAt

      const checkoutRows = await db
        .select()
        .from(checkouts)
        .where(and(eq(checkouts.organizationId, organizationId), eq(checkouts.saleId, sale.id)))
        .limit(1)
      const heldBookings = checkoutRows[0]
        ? await db
            .select()
            .from(bookings)
            .where(
              and(
                eq(bookings.organizationId, organizationId),
                eq(bookings.checkoutId, checkoutRows[0].id),
                isNull(bookings.confirmedAt),
                isNull(bookings.cancelledAt),
              ),
            )
        : []

      const attendeeList = parseAttendees(sale.attendees)
      const finalAttendees = attendeeList.length > 0 ? attendeeList : [{ member_id: sale.memberId }]

      if (heldBookings.length === 0) {
        for (const attendee of finalAttendees) {
          if (attendee.member_id) {
            const live = await releaseExpiredHoldForMember(db, organizationId, occ.id, attendee.member_id, options.nowIso)
            if (live) {
              throw new ApiError(422, 'booking_not_allowed', 'An attendee already has a spot at this time.')
            }
          }
        }
        const taken = await countFillingBookings(db, organizationId, occ.id, options.nowIso)
        const left = occ.capacity - taken
        if (left <= 0) throw new ApiError(422, 'occurrence_full', 'This time is full.')
        if (finalAttendees.length > left) {
          throw new ApiError(
            422,
            'occurrence_full',
            `Only ${left} ${left === 1 ? 'spot is' : 'spots are'} left at this time.`,
          )
        }
      }

      await db.insert(fulfillments).values({
        id: fulfillmentId,
        organizationId,
        saleLineItemId: line.id,
        memberId: sale.memberId,
        membershipId: null,
        fulfilledByUserId: options.actorUserId,
        fulfilledAt: options.nowIso,
        earlyReason,
        unpaidMinor: balance,
        createdAt: options.nowIso,
        updatedAt: options.nowIso,
      })

      const grantId = crypto.randomUUID()
      await db.insert(benefitGrants).values({
        id: grantId,
        organizationId,
        memberId: sale.memberId,
        fulfillmentId,
        membershipPeriodId: null,
        origin: 'purchase',
        grantedAt: options.nowIso,
        createdAt: options.nowIso,
        updatedAt: options.nowIso,
      })

      const entitlementId = crypto.randomUUID()
      const ticketBenefit = terms.benefits[0]
      await db.insert(entitlements).values({
        id: entitlementId,
        organizationId,
        benefitGrantId: grantId,
        memberId: sale.memberId,
        locationId: ticketBenefit?.location_id ?? null,
        kind: 'program_access',
        name: ticketBenefit?.name ?? line.productName,
        startsAt: grantStartsAt,
        endsAt: grantEndsAt,
        usageLimit: line.quantity,
        usedCount: 0,
        programIds: JSON.stringify(ticketBenefit?.program_ids ?? []),
        programKind: ticketBenefit?.program_kind ?? null,
        occurrenceId,
        createdAt: options.nowIso,
        updatedAt: options.nowIso,
      })

      let usedCount = 0
      if (heldBookings.length > 0) {
        for (const held of heldBookings) {
          await db
            .update(bookings)
            .set({
              entitlementId,
              saleId: sale.id,
              confirmedAt: options.nowIso,
              heldUntil: null,
              updatedAt: options.nowIso,
            })
            .where(eq(bookings.id, held.id))
          await db.insert(entitlementUsages).values({
            id: crypto.randomUUID(),
            organizationId,
            entitlementId,
            bookingId: held.id,
            usedAt: options.nowIso,
            createdAt: options.nowIso,
            updatedAt: options.nowIso,
          })
          usedCount += 1
        }
      } else {
        for (const attendee of finalAttendees) {
          const bookingId = crypto.randomUUID()
          await db.insert(bookings).values({
            id: bookingId,
            organizationId,
            memberId: attendee.member_id ?? null,
            holderMemberId: sale.memberId,
            occurrenceId: occ.id,
            entitlementId,
            saleId: sale.id,
            bookedByUserId: options.actorUserId,
            confirmedAt: options.nowIso,
            guestName: attendee.member_id ? null : (attendee.guest_name ?? null),
            guestEmail: attendee.member_id ? null : (attendee.guest_email ?? null),
            createdAt: options.nowIso,
            updatedAt: options.nowIso,
          })
          await db.insert(entitlementUsages).values({
            id: crypto.randomUUID(),
            organizationId,
            entitlementId,
            bookingId,
            usedAt: options.nowIso,
            createdAt: options.nowIso,
            updatedAt: options.nowIso,
          })
          usedCount += 1
        }
      }

      await db
        .update(entitlements)
        .set({ usedCount, updatedAt: options.nowIso })
        .where(eq(entitlements.id, entitlementId))

      anyCreated = true
      continue
    } else {
      await db.insert(fulfillments).values({
        id: fulfillmentId,
        organizationId,
        saleLineItemId: line.id,
        memberId: sale.memberId,
        membershipId: null,
        fulfilledByUserId: options.actorUserId,
        fulfilledAt: options.nowIso,
        earlyReason,
        unpaidMinor: balance,
        createdAt: options.nowIso,
        updatedAt: options.nowIso,
      })
    }

    const grantId = crypto.randomUUID()
    await db.insert(benefitGrants).values({
      id: grantId,
      organizationId,
      memberId: sale.memberId,
      fulfillmentId,
      membershipPeriodId,
      origin: 'purchase',
      grantedAt: options.nowIso,
      createdAt: options.nowIso,
      updatedAt: options.nowIso,
    })

    for (const benefit of terms.benefits) {
      const scaledLimit = benefit.usage_limit === null ? null : benefit.usage_limit * line.quantity
      await db.insert(entitlements).values({
        id: crypto.randomUUID(),
        organizationId,
        benefitGrantId: grantId,
        memberId: sale.memberId,
        locationId: benefit.location_id,
        kind: benefit.kind,
        name: benefit.name,
        startsAt: grantStartsAt,
        endsAt: grantEndsAt,
        usageLimit: scaledLimit,
        usedCount: 0,
        programIds: JSON.stringify(benefit.program_ids),
        programKind: benefit.program_kind,
        occurrenceId: null,
        createdAt: options.nowIso,
        updatedAt: options.nowIso,
      })
    }

    anyCreated = true
  }

  return { created: anyCreated }
}

export async function voidSaleRecord(
  db: AppDb,
  organizationId: string,
  saleId: string,
  actorUserId: string,
  reason: string,
  nowIso: string,
): Promise<void> {
  const saleRows = await db
    .select()
    .from(sales)
    .where(and(eq(sales.organizationId, organizationId), eq(sales.id, saleId)))
    .limit(1)
  const sale = saleRows[0]
  if (!sale) throw new ApiError(404, 'not_found', 'The record was not found.')
  if (sale.voidedAt !== null) return

  const trimmed = reason.trim()
  if (!trimmed) {
    throw new ApiError(422, 'validation_failed', 'Sale is invalid.', { void_reason: ["can't be blank"] })
  }

  const delivered = await db
    .select({ id: fulfillments.id })
    .from(fulfillments)
    .innerJoin(
      saleLineItems,
      and(eq(saleLineItems.id, fulfillments.saleLineItemId), eq(saleLineItems.organizationId, organizationId)),
    )
    .where(and(eq(fulfillments.organizationId, organizationId), eq(saleLineItems.saleId, sale.id)))
    .limit(1)
  if (delivered[0]) {
    throw new ApiError(422, 'sale_not_voidable', 'A fulfilled sale cannot be void. Revoke its access instead.')
  }

  const kept = sale.paidMinor - sale.refundedMinor
  if (kept > 0) {
    throw new ApiError(422, 'sale_not_voidable', `Refund the ${kept} kept on this sale before you void it.`)
  }

  await db
    .update(sales)
    .set({
      voidedAt: nowIso,
      voidedByUserId: actorUserId,
      voidReason: trimmed,
      updatedAt: nowIso,
    })
    .where(eq(sales.id, sale.id))
}

export async function revokeSaleFulfillments(
  db: AppDb,
  organizationId: string,
  saleId: string,
  actorUserId: string,
  reason: string,
  nowIso: string,
): Promise<void> {
  const saleRows = await db
    .select()
    .from(sales)
    .where(and(eq(sales.organizationId, organizationId), eq(sales.id, saleId)))
    .limit(1)
  if (!saleRows[0]) throw new ApiError(404, 'not_found', 'The record was not found.')

  const trimmed = reason.trim()
  if (!trimmed) {
    throw new ApiError(422, 'validation_failed', 'Fulfillment is invalid.', { revoke_reason: ["can't be blank"] })
  }

  const saleFulfillments = await db
    .select({ fulfillment: fulfillments })
    .from(fulfillments)
    .innerJoin(
      saleLineItems,
      and(eq(saleLineItems.id, fulfillments.saleLineItemId), eq(saleLineItems.organizationId, organizationId)),
    )
    .where(and(eq(fulfillments.organizationId, organizationId), eq(saleLineItems.saleId, saleId)))

  if (saleFulfillments.length === 0) {
    throw new ApiError(422, 'sale_not_delivered', 'This sale has not been fulfilled, so there is no access to revoke.')
  }

  for (const { fulfillment } of saleFulfillments) {
    if (fulfillment.revokedAt !== null) continue
    await db
      .update(fulfillments)
      .set({
        revokedAt: nowIso,
        revokedByUserId: actorUserId,
        revokeReason: trimmed,
        updatedAt: nowIso,
      })
      .where(eq(fulfillments.id, fulfillment.id))

    await db
      .update(membershipPeriods)
      .set({ revokedAt: nowIso, updatedAt: nowIso })
      .where(and(eq(membershipPeriods.organizationId, organizationId), eq(membershipPeriods.fulfillmentId, fulfillment.id)))

    const grantRows = await db
      .select()
      .from(benefitGrants)
      .where(and(eq(benefitGrants.organizationId, organizationId), eq(benefitGrants.fulfillmentId, fulfillment.id)))

    for (const grant of grantRows) {
      const entRows = await db
        .select()
        .from(entitlements)
        .where(and(eq(entitlements.organizationId, organizationId), eq(entitlements.benefitGrantId, grant.id)))

      await db
        .update(entitlements)
        .set({ revokedAt: nowIso, updatedAt: nowIso })
        .where(and(eq(entitlements.organizationId, organizationId), eq(entitlements.benefitGrantId, grant.id)))

      for (const ent of entRows) {
        const futureBookings = await db
          .select({ booking: bookings })
          .from(bookings)
          .innerJoin(occurrences, and(eq(occurrences.id, bookings.occurrenceId), eq(occurrences.organizationId, organizationId)))
          .where(
            and(
              eq(bookings.organizationId, organizationId),
              eq(bookings.entitlementId, ent.id),
              isNull(bookings.cancelledAt),
              gt(occurrences.startsAt, nowIso),
            ),
          )
        for (const { booking } of futureBookings) {
          await cancelBookingRecord(db, organizationId, booking, {
            actorUserId,
            reason: `Access revoked: ${trimmed}`,
            nowIso,
            returnUse: false,
            force: true,
          })
        }
      }
    }
  }
}
