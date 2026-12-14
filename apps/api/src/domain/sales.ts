import { and, asc, eq, gt, isNull } from 'drizzle-orm'
import { DateTime, Effect, Predicate } from 'effect'
import { Database } from '../db/client.ts'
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
  type prices,
  productBenefits,
  type products,
  type productVariants,
  programs,
  refunds,
  saleLineItems,
  sales,
} from '../db/schema.ts'
import type { MemberRow, OrganizationRow } from '../env.ts'
import { type ApiError, apiError } from '../http/errors.ts'
import { assertSameFingerprint, requestFingerprint } from '../http/idempotency.ts'
import { cancelBookingRecord, countFillingBookings, releaseExpiredHoldForMember } from './bookings.ts'
import { benefitScopeCoversProgram, loadPriceWithProductAndVariant, requireSaleById } from './queries.ts'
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

function addDaysIso(baseIso: string, days: number): string {
  return DateTime.formatIso(DateTime.add(DateTime.makeUnsafe(baseIso), { days }))
}

export const takeSaleNumber = Effect.fn('Sales.takeSaleNumber')(function* (organizationId: string, nowIso: string) {
  const database = yield* Database
  const rows = yield* database.query((db) =>
    db.select().from(organizations).where(eq(organizations.id, organizationId)).limit(1),
  )
  const org = rows[0]
  if (!org) return yield* apiError(404, 'not_found', 'The organization was not found.')
  const sequence = org.nextSaleNumber
  const number = `${org.saleNumberPrefix}${sequence}${org.saleNumberSuffix}`
  yield* database.query((db) =>
    db
      .update(organizations)
      .set({ nextSaleNumber: sequence + 1, updatedAt: nowIso })
      .where(eq(organizations.id, organizationId)),
  )
  return { sequence, number }
})

export const resolveTicketOccurrence = Effect.fn('Sales.resolveTicketOccurrence')(function* (
  organizationId: string,
  productKind: string,
  variantId: string,
  occurrenceId: string | null,
  nowIso: string,
) {
  if (productKind !== 'ticket') {
    if (occurrenceId) return yield* apiError(422, 'occurrence_required', 'Only a ticket is sold for a time.')
    return null
  }
  if (!occurrenceId) {
    return yield* apiError(422, 'occurrence_required', 'Choose the time this ticket is for.')
  }

  const database = yield* Database
  const rows = yield* database.query((db) =>
    db
      .select({ occurrence: occurrences, program: programs })
      .from(occurrences)
      .innerJoin(programs, and(eq(programs.id, occurrences.programId), eq(programs.organizationId, organizationId)))
      .where(and(eq(occurrences.organizationId, organizationId), eq(occurrences.id, occurrenceId)))
      .limit(1),
  )
  const match = rows[0]
  if (!match) return yield* apiError(422, 'occurrence_required', 'That time was not found.')

  const variantBenefits = yield* database.query((db) =>
    db
      .select()
      .from(productBenefits)
      .where(and(eq(productBenefits.organizationId, organizationId), eq(productBenefits.variantId, variantId))),
  )

  const covers = variantBenefits.some((b) =>
    benefitScopeCoversProgram(b, match.program, { checkLocation: false }),
  )
  if (variantBenefits.length > 0 && !covers) {
    return yield* apiError(422, 'occurrence_required', `This ticket is not for ${match.program.name}.`)
  }
  if (match.occurrence.cancelledAt !== null) {
    return yield* apiError(422, 'occurrence_unavailable', 'That time was cancelled.')
  }
  if (match.occurrence.endsAt <= nowIso) {
    return yield* apiError(422, 'occurrence_unavailable', 'That time has already ended.')
  }
  return match.occurrence
})

export const buildAttendeeEntries = Effect.fnUntraced(function* (
  buyer: MemberRow,
  quantity: number,
  rawEntries: unknown,
  allowOtherMembers: boolean,
): Effect.fn.Return<StoredAttendee[], ApiError> {
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_ATTENDEES) {
    return yield* apiError(422, 'attendees_invalid', `Choose from 1 to ${MAX_ATTENDEES} spots.`)
  }
  if (rawEntries === undefined || rawEntries === null) {
    if (quantity === 1) return [{ member_id: buyer.id }]
    return yield* apiError(422, 'attendees_invalid', 'Name who comes to each spot.')
  }
  if (!Array.isArray(rawEntries) || rawEntries.length !== quantity) {
    return yield* apiError(422, 'attendees_invalid', `List ${quantity} attendee(s) for ${quantity} spot(s).`)
  }

  const seenMembers = new Set<string>()
  const result: StoredAttendee[] = []
  for (const raw of rawEntries) {
    if (!Predicate.isObject(raw)) {
      return yield* apiError(422, 'attendees_invalid', 'Each attendee must be an object.')
    }
    const item = raw as Record<string, unknown>
    if (item.self === true) {
      if (seenMembers.has(buyer.id)) {
        return yield* apiError(422, 'attendees_invalid', 'Each member can take only one spot.')
      }
      seenMembers.add(buyer.id)
      result.push({ member_id: buyer.id })
    } else if (Predicate.isString(item.member_id) && item.member_id.trim()) {
      const mid = item.member_id.trim()
      if (!allowOtherMembers && mid !== buyer.id) {
        return yield* apiError(422, 'attendees_invalid', 'Online buyers can name only themselves and guests.')
      }
      if (seenMembers.has(mid)) {
        return yield* apiError(422, 'attendees_invalid', 'Each member can take only one spot.')
      }
      seenMembers.add(mid)
      result.push({ member_id: mid })
    } else {
      const guestName = Predicate.isString(item.guest_name) ? item.guest_name.trim() : ''
      const guestEmail =
        Predicate.isString(item.guest_email) && item.guest_email.trim() ? item.guest_email.trim() : null
      if (!guestName) {
        return yield* apiError(422, 'attendees_invalid', 'Each guest needs a name.')
      }
      result.push({ guest_name: guestName, guest_email: guestEmail })
    }
  }
  return result
})

interface PriceLineSnapshot {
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
}

export const snapshotPriceLine = Effect.fn('Sales.snapshotPriceLine')(function* (
  organizationId: string,
  priceRow: typeof prices.$inferSelect,
  productRow: typeof products.$inferSelect,
  variantRow: typeof productVariants.$inferSelect,
  quantity: number,
) {
  const database = yield* Database
  const benefitRows = yield* database.query((db) =>
    db
      .select()
      .from(productBenefits)
      .where(and(eq(productBenefits.organizationId, organizationId), eq(productBenefits.variantId, variantRow.id)))
      .orderBy(asc(productBenefits.createdAt)),
  )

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

  const snapshot: PriceLineSnapshot = {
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
  return snapshot
})

export const recordDeskSale = Effect.fn('Sales.recordDeskSale')(function* (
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
) {
  const database = yield* Database
  const requested =
    input.lines !== undefined && input.lines !== null
      ? input.lines.map((l) => ({ price_id: l.price_id, quantity: l.quantity ?? 1 }))
      : [{ price_id: input.priceId ?? '', quantity: input.quantity ?? 1 }]

  const fp = yield* requestFingerprint({
    member_id: input.memberId,
    location_id: input.locationId,
    requested,
    occurrence_id: input.occurrenceId ?? null,
    attendees: input.attendees ?? null,
  })

  const existing = yield* database.query((db) =>
    db
      .select()
      .from(sales)
      .where(and(eq(sales.organizationId, organization.id), eq(sales.idempotencyKey, idempotencyKey)))
      .limit(1),
  )
  if (existing[0]) {
    yield* assertSameFingerprint(existing[0].requestFingerprint, fp)
    return { saleId: existing[0].id, created: false }
  }

  const [memberRows, locationRows] = yield* Effect.all(
    [
      database.query((db) =>
        db
          .select()
          .from(members)
          .where(and(eq(members.organizationId, organization.id), eq(members.id, input.memberId)))
          .limit(1),
      ),
      database.query((db) =>
        db
          .select()
          .from(locations)
          .where(and(eq(locations.organizationId, organization.id), eq(locations.id, input.locationId)))
          .limit(1),
      ),
    ],
    { concurrency: 'unbounded' },
  )

  const errors: Record<string, string[]> = {}
  if (!memberRows[0]) errors.member_id = ['was not found']
  if (!locationRows[0]) errors.location_id = ['was not found']
  if (requested.length === 0) errors.lines = ['must include a product']
  if (requested.length > MAX_LINES) errors.lines = [`can hold up to ${MAX_LINES} products`]
  if (Object.keys(errors).length > 0) {
    return yield* apiError(422, 'validation_failed', 'Sale is invalid.', errors)
  }

  const member = memberRows[0]!
  const seenPrices = new Set<string>()
  const resolvedLines: PriceLineSnapshot[] = []

  for (const req of requested) {
    if (seenPrices.has(req.price_id)) {
      return yield* apiError(422, 'validation_failed', 'Sale is invalid.', {
        lines: ['list each price once. Change its quantity instead.'],
      })
    }
    seenPrices.add(req.price_id)

    const match = yield* loadPriceWithProductAndVariant(organization.id, req.price_id)
    if (!match) {
      return yield* apiError(422, 'validation_failed', 'Sale is invalid.', {
        [input.lines ? 'lines' : 'price_id']: ['was not found'],
      })
    }
    if (!match.price.available || match.price.archivedAt !== null || match.variant.archivedAt !== null) {
      return yield* apiError(422, 'price_unavailable', 'This price is archived or not available for new sales.')
    }
    if (!Number.isInteger(req.quantity) || req.quantity < 1 || req.quantity > MAX_ATTENDEES) {
      return yield* apiError(422, 'validation_failed', 'Sale is invalid.', {
        lines: [`quantity must be between 1 and ${MAX_ATTENDEES}`],
      })
    }
    if (req.quantity > 1 && match.product.kind === 'membership') {
      return yield* apiError(422, 'validation_failed', 'Sale is invalid.', {
        lines: ['quantity must be 1 for a membership'],
      })
    }
    resolvedLines.push(
      yield* snapshotPriceLine(organization.id, match.price, match.product, match.variant, req.quantity),
    )
  }

  const membershipCount = resolvedLines.filter((l) => l.terms.kind === 'membership').length
  if (membershipCount > 1) {
    return yield* apiError(422, 'validation_failed', 'Sale is invalid.', { lines: ['can hold one membership'] })
  }
  const hasTicket = resolvedLines.some((l) => l.terms.kind === 'ticket')
  if (resolvedLines.length > 1 && hasTicket) {
    return yield* apiError(422, 'validation_failed', 'Sale is invalid.', {
      lines: ['can hold a ticket only on its own'],
    })
  }

  const firstLine = resolvedLines[0]!
  let occurrence: typeof occurrences.$inferSelect | null = null
  if (resolvedLines.length === 1) {
    occurrence = yield* resolveTicketOccurrence(
      organization.id,
      firstLine.terms.kind,
      firstLine.variantId,
      input.occurrenceId ?? null,
      nowIso,
    )
  } else if (input.occurrenceId) {
    return yield* apiError(422, 'occurrence_required', 'Only a ticket is sold for a time.')
  }

  let attendeeList: StoredAttendee[] = []
  if (occurrence) {
    attendeeList = yield* buildAttendeeEntries(member, firstLine.quantity, input.attendees, true)
  } else if (input.attendees !== undefined && input.attendees !== null) {
    return yield* apiError(422, 'attendees_invalid', 'Only a ticket names who comes to each spot.')
  }

  const totalMinor = resolvedLines.reduce((sum, l) => sum + l.totalMinor, 0)
  const { sequence, number } = yield* takeSaleNumber(organization.id, nowIso)
  const saleId = crypto.randomUUID()

  yield* database.query((db) =>
    db.insert(sales).values({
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
    }),
  )

  for (const line of resolvedLines) {
    yield* database.query((db) =>
      db.insert(saleLineItems).values({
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
      }),
    )
  }

  return { saleId, created: true }
})

export const recordRenewalSale = Effect.fn('Sales.recordRenewalSale')(function* (
  organization: OrganizationRow,
  actorUserId: string,
  idempotencyKey: string,
  memberId: string,
  locationId: string,
  nowIso: string,
) {
  const database = yield* Database
  const fp = yield* requestFingerprint({ renewal: true, member_id: memberId, location_id: locationId })
  const existing = yield* database.query((db) =>
    db
      .select()
      .from(sales)
      .where(and(eq(sales.organizationId, organization.id), eq(sales.idempotencyKey, idempotencyKey)))
      .limit(1),
  )
  if (existing[0]) {
    yield* assertSameFingerprint(existing[0].requestFingerprint, fp)
    return { saleId: existing[0].id, created: false }
  }

  const [memberRows, locationRows] = yield* Effect.all(
    [
      database.query((db) =>
        db
          .select()
          .from(members)
          .where(and(eq(members.organizationId, organization.id), eq(members.id, memberId)))
          .limit(1),
      ),
      database.query((db) =>
        db
          .select()
          .from(locations)
          .where(and(eq(locations.organizationId, organization.id), eq(locations.id, locationId)))
          .limit(1),
      ),
    ],
    { concurrency: 'unbounded' },
  )
  const errors: Record<string, string[]> = {}
  if (!memberRows[0]) errors.member_id = ['was not found']
  if (!locationRows[0]) errors.location_id = ['was not found']
  if (Object.keys(errors).length > 0) {
    return yield* apiError(422, 'validation_failed', 'Sale is invalid.', errors)
  }

  const membershipRows = yield* database.query((db) =>
    db
      .select()
      .from(memberships)
      .where(and(eq(memberships.organizationId, organization.id), eq(memberships.memberId, memberId)))
      .limit(1),
  )
  const membership = membershipRows[0]
  if (!membership) {
    return yield* apiError(
      422,
      'renewal_unavailable',
      'This member has no fulfilled membership to renew. Sell a new membership instead.',
    )
  }

  const periodRows = yield* database.query((db) =>
    db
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
      ),
  )

  const latest = periodRows.sort((a, b) => (a.period.endsAt > b.period.endsAt ? -1 : 1))[0]
  if (!latest) {
    return yield* apiError(
      422,
      'renewal_unavailable',
      'This member has no fulfilled membership to renew. Sell a new membership instead.',
    )
  }

  const agreed = latest.lineItem
  const { sequence, number } = yield* takeSaleNumber(organization.id, nowIso)
  const saleId = crypto.randomUUID()

  yield* database.query((db) =>
    db.insert(sales).values({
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
    }),
  )

  yield* database.query((db) =>
    db.insert(saleLineItems).values({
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
    }),
  )

  return { saleId, created: true }
})

export const recordSalePayment = Effect.fn('Sales.recordSalePayment')(function* (
  organizationId: string,
  saleId: string,
  actorUserId: string,
  idempotencyKey: string,
  input: { amountMinor: unknown; method: unknown; reference?: unknown },
  nowIso: string,
) {
  const database = yield* Database
  const sale = yield* requireSaleById(organizationId, saleId)

  const reference = Predicate.isString(input.reference) && input.reference.trim() ? input.reference.trim() : null
  const fp = yield* requestFingerprint({
    sale_id: sale.id,
    amount_minor: input.amountMinor,
    method: input.method,
    reference,
  })

  const existing = yield* database.query((db) =>
    db
      .select()
      .from(payments)
      .where(and(eq(payments.organizationId, organizationId), eq(payments.idempotencyKey, idempotencyKey)))
      .limit(1),
  )
  if (existing[0]) {
    yield* assertSameFingerprint(existing[0].requestFingerprint, fp)
    return { created: false }
  }

  if (sale.voidedAt !== null) {
    return yield* apiError(422, 'sale_voided', 'This sale is void. Record a new sale instead.')
  }

  const errors: Record<string, string[]> = {}
  const amount = input.amountMinor
  const method = input.method
  if (!Predicate.isNumber(amount) || !Number.isInteger(amount) || amount <= 0) {
    errors.amount_minor = ['must be greater than 0']
  }
  if (method !== 'cash' && method !== 'bank_transfer') {
    errors.method = ['must be cash or bank_transfer']
  }
  if (Object.keys(errors).length > 0) {
    return yield* apiError(422, 'validation_failed', 'Payment is invalid.', errors)
  }

  const validAmount = amount as number
  const validMethod = method as 'cash' | 'bank_transfer'
  const balance = sale.totalMinor - sale.paidMinor
  if (validAmount > balance) {
    return yield* apiError(422, 'overpayment', `Payment of ${validAmount} exceeds the balance of ${balance}.`)
  }

  yield* database.query((db) =>
    db.insert(payments).values({
      id: crypto.randomUUID(),
      organizationId,
      saleId: sale.id,
      recordedByUserId: actorUserId,
      amountMinor: validAmount,
      currency: sale.currency,
      paymentMethod: validMethod,
      reference,
      receivedAt: nowIso,
      idempotencyKey,
      requestFingerprint: fp,
      createdAt: nowIso,
      updatedAt: nowIso,
    }),
  )

  yield* database.query((db) =>
    db
      .update(sales)
      .set({ paidMinor: sale.paidMinor + validAmount, updatedAt: nowIso })
      .where(eq(sales.id, sale.id)),
  )

  return { created: true }
})

export const recordSaleRefund = Effect.fn('Sales.recordSaleRefund')(function* (
  organizationId: string,
  saleId: string,
  actorUserId: string,
  idempotencyKey: string,
  input: { paymentId: unknown; amountMinor: unknown; reason: unknown },
  nowIso: string,
) {
  const database = yield* Database
  const sale = yield* requireSaleById(organizationId, saleId)

  const fp = yield* requestFingerprint({
    sale_id: sale.id,
    payment_id: input.paymentId,
    amount_minor: input.amountMinor,
    reason: input.reason,
  })
  const existing = yield* database.query((db) =>
    db
      .select()
      .from(refunds)
      .where(and(eq(refunds.organizationId, organizationId), eq(refunds.idempotencyKey, idempotencyKey)))
      .limit(1),
  )
  if (existing[0]) {
    yield* assertSameFingerprint(existing[0].requestFingerprint, fp)
    return { created: false }
  }

  if (sale.voidedAt !== null) {
    return yield* apiError(422, 'sale_voided', 'This sale is void. Record a new sale instead.')
  }

  const paymentId = Predicate.isString(input.paymentId) ? input.paymentId : ''
  const amount = input.amountMinor
  const reason = Predicate.isString(input.reason) ? input.reason.trim() : ''
  const errors: Record<string, string[]> = {}
  if (!Predicate.isNumber(amount) || !Number.isInteger(amount) || amount <= 0) {
    errors.amount_minor = ['must be greater than 0']
  }
  if (!reason) errors.reason = ["can't be blank"]

  const paymentRows = paymentId
    ? yield* database.query((db) =>
        db
          .select()
          .from(payments)
          .where(
            and(eq(payments.organizationId, organizationId), eq(payments.saleId, sale.id), eq(payments.id, paymentId)),
          )
          .limit(1),
      )
    : []
  const payment = paymentRows[0]
  if (!payment) errors.payment_id = ['was not found']

  if (Object.keys(errors).length > 0) {
    return yield* apiError(422, 'validation_failed', 'Refund is invalid.', errors)
  }

  const validPayment = payment!
  const validAmount = amount as number
  const existingRefunds = yield* database.query((db) =>
    db
      .select({ amountMinor: refunds.amountMinor })
      .from(refunds)
      .where(and(eq(refunds.organizationId, organizationId), eq(refunds.paymentId, validPayment.id))),
  )
  const refundedSoFar = existingRefunds.reduce((sum, r) => sum + r.amountMinor, 0)
  const refundable = validPayment.amountMinor - refundedSoFar
  if (validAmount > refundable) {
    return yield* apiError(
      422,
      'refund_exceeds_payment',
      `Refund of ${validAmount} exceeds the refundable amount of ${refundable}.`,
    )
  }

  yield* database.query((db) =>
    db.insert(refunds).values({
      id: crypto.randomUUID(),
      organizationId,
      saleId: sale.id,
      paymentId: validPayment.id,
      recordedByUserId: actorUserId,
      amountMinor: validAmount,
      currency: sale.currency,
      reason,
      refundedAt: nowIso,
      idempotencyKey,
      requestFingerprint: fp,
      createdAt: nowIso,
      updatedAt: nowIso,
    }),
  )

  yield* database.query((db) =>
    db
      .update(sales)
      .set({ refundedMinor: sale.refundedMinor + validAmount, updatedAt: nowIso })
      .where(eq(sales.id, sale.id)),
  )

  return { created: true }
})

interface FulfillmentContext {
  organizationId: string
  sale: typeof sales.$inferSelect
  line: typeof saleLineItems.$inferSelect
  terms: StoredLineTerms
  actorUserId: string | null
  earlyReason: string | null
  balance: number
  nowIso: string
}

const insertFulfillmentRecord = Effect.fn('Sales.insertFulfillmentRecord')(function* (
  ctx: FulfillmentContext,
  membershipId: string | null,
) {
  const database = yield* Database
  const fulfillmentId = crypto.randomUUID()
  yield* database.query((db) =>
    db.insert(fulfillments).values({
      id: fulfillmentId,
      organizationId: ctx.organizationId,
      saleLineItemId: ctx.line.id,
      memberId: ctx.sale.memberId,
      membershipId,
      fulfilledByUserId: ctx.actorUserId,
      fulfilledAt: ctx.nowIso,
      earlyReason: ctx.earlyReason,
      unpaidMinor: ctx.balance,
      createdAt: ctx.nowIso,
      updatedAt: ctx.nowIso,
    }),
  )
  return fulfillmentId
})

const grantPurchaseBenefits = Effect.fn('Sales.grantPurchaseBenefits')(function* (
  ctx: FulfillmentContext,
  fulfillmentId: string,
  membershipPeriodId: string | null,
  grantStartsAt: string,
  grantEndsAt: string,
) {
  const database = yield* Database
  const grantId = crypto.randomUUID()
  yield* database.query((db) =>
    db.insert(benefitGrants).values({
      id: grantId,
      organizationId: ctx.organizationId,
      memberId: ctx.sale.memberId,
      fulfillmentId,
      membershipPeriodId,
      origin: 'purchase',
      grantedAt: ctx.nowIso,
      createdAt: ctx.nowIso,
      updatedAt: ctx.nowIso,
    }),
  )

  for (const benefit of ctx.terms.benefits) {
    const scaledLimit = benefit.usage_limit === null ? null : benefit.usage_limit * ctx.line.quantity
    yield* database.query((db) =>
      db.insert(entitlements).values({
        id: crypto.randomUUID(),
        organizationId: ctx.organizationId,
        benefitGrantId: grantId,
        memberId: ctx.sale.memberId,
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
        createdAt: ctx.nowIso,
        updatedAt: ctx.nowIso,
      }),
    )
  }
})

const fulfillMembershipLine = Effect.fn('Sales.fulfillMembershipLine')(function* (ctx: FulfillmentContext) {
  const database = yield* Database
  let membershipRows = yield* database.query((db) =>
    db
      .select()
      .from(memberships)
      .where(and(eq(memberships.organizationId, ctx.organizationId), eq(memberships.memberId, ctx.sale.memberId)))
      .limit(1),
  )
  if (!membershipRows[0]) {
    const newMembershipId = crypto.randomUUID()
    yield* database.query((db) =>
      db.insert(memberships).values({
        id: newMembershipId,
        organizationId: ctx.organizationId,
        memberId: ctx.sale.memberId,
        createdAt: ctx.nowIso,
        updatedAt: ctx.nowIso,
      }),
    )
    membershipRows = yield* database.query((db) =>
      db.select().from(memberships).where(eq(memberships.id, newMembershipId)).limit(1),
    )
  }
  const membershipId = membershipRows[0]!.id

  const existingPeriods = yield* database.query((db) =>
    db
      .select()
      .from(membershipPeriods)
      .where(
        and(
          eq(membershipPeriods.organizationId, ctx.organizationId),
          eq(membershipPeriods.membershipId, membershipId),
          isNull(membershipPeriods.revokedAt),
        ),
      ),
  )
  const maxEnd = existingPeriods.reduce<string | null>(
    (max, p) => (max === null || p.endsAt > max ? p.endsAt : max),
    null,
  )
  const grantStartsAt = maxEnd && maxEnd > ctx.sale.purchasedAt ? maxEnd : ctx.sale.purchasedAt
  const grantEndsAt = addDaysIso(grantStartsAt, ctx.terms.duration_days ?? 30)

  const fulfillmentId = yield* insertFulfillmentRecord(ctx, membershipId)
  const periodId = crypto.randomUUID()
  yield* database.query((db) =>
    db.insert(membershipPeriods).values({
      id: periodId,
      organizationId: ctx.organizationId,
      membershipId,
      fulfillmentId,
      startsAt: grantStartsAt,
      endsAt: grantEndsAt,
      createdAt: ctx.nowIso,
      updatedAt: ctx.nowIso,
    }),
  )

  yield* grantPurchaseBenefits(ctx, fulfillmentId, periodId, grantStartsAt, grantEndsAt)
})

const fulfillTicketLine = Effect.fn('Sales.fulfillTicketLine')(function* (ctx: FulfillmentContext) {
  const database = yield* Database
  const saleOccurrenceId = ctx.sale.occurrenceId
  if (!saleOccurrenceId) return yield* apiError(422, 'occurrence_required', 'Choose the time this ticket is for.')
  const occRows = yield* database.query((db) =>
    db
      .select()
      .from(occurrences)
      .where(and(eq(occurrences.organizationId, ctx.organizationId), eq(occurrences.id, saleOccurrenceId)))
      .limit(1),
  )
  const occ = occRows[0]
  if (!occ) return yield* apiError(404, 'not_found', 'The record was not found.')
  if (occ.cancelledAt !== null) return yield* apiError(422, 'occurrence_unavailable', 'This time was cancelled.')
  if (occ.endsAt <= ctx.nowIso) {
    return yield* apiError(422, 'occurrence_unavailable', 'This time has already ended.')
  }

  const grantStartsAt = ctx.sale.purchasedAt < occ.startsAt ? ctx.sale.purchasedAt : occ.startsAt
  const grantEndsAt = occ.endsAt

  const checkoutRows = yield* database.query((db) =>
    db
      .select()
      .from(checkouts)
      .where(and(eq(checkouts.organizationId, ctx.organizationId), eq(checkouts.saleId, ctx.sale.id)))
      .limit(1),
  )
  const checkout = checkoutRows[0]
  const heldBookings = checkout
    ? yield* database.query((db) =>
        db
          .select()
          .from(bookings)
          .where(
            and(
              eq(bookings.organizationId, ctx.organizationId),
              eq(bookings.checkoutId, checkout.id),
              isNull(bookings.confirmedAt),
              isNull(bookings.cancelledAt),
            ),
          ),
      )
    : []

  const attendeeList = parseAttendees(ctx.sale.attendees)
  const finalAttendees = attendeeList.length > 0 ? attendeeList : [{ member_id: ctx.sale.memberId }]

  if (heldBookings.length === 0) {
    for (const attendee of finalAttendees) {
      if (attendee.member_id) {
        const live = yield* releaseExpiredHoldForMember(ctx.organizationId, occ.id, attendee.member_id, ctx.nowIso)
        if (live) {
          return yield* apiError(422, 'booking_not_allowed', 'An attendee already has a spot at this time.')
        }
      }
    }
    const taken = yield* countFillingBookings(ctx.organizationId, occ.id, ctx.nowIso)
    const left = occ.capacity - taken
    if (left <= 0) return yield* apiError(422, 'occurrence_full', 'This time is full.')
    if (finalAttendees.length > left) {
      return yield* apiError(
        422,
        'occurrence_full',
        `Only ${left} ${left === 1 ? 'spot is' : 'spots are'} left at this time.`,
      )
    }
  }

  const fulfillmentId = yield* insertFulfillmentRecord(ctx, null)
  const grantId = crypto.randomUUID()
  yield* database.query((db) =>
    db.insert(benefitGrants).values({
      id: grantId,
      organizationId: ctx.organizationId,
      memberId: ctx.sale.memberId,
      fulfillmentId,
      membershipPeriodId: null,
      origin: 'purchase',
      grantedAt: ctx.nowIso,
      createdAt: ctx.nowIso,
      updatedAt: ctx.nowIso,
    }),
  )

  const entitlementId = crypto.randomUUID()
  const ticketBenefit = ctx.terms.benefits[0]
  yield* database.query((db) =>
    db.insert(entitlements).values({
      id: entitlementId,
      organizationId: ctx.organizationId,
      benefitGrantId: grantId,
      memberId: ctx.sale.memberId,
      locationId: ticketBenefit?.location_id ?? null,
      kind: 'program_access',
      name: ticketBenefit?.name ?? ctx.line.productName,
      startsAt: grantStartsAt,
      endsAt: grantEndsAt,
      usageLimit: ctx.line.quantity,
      usedCount: 0,
      programIds: JSON.stringify(ticketBenefit?.program_ids ?? []),
      programKind: ticketBenefit?.program_kind ?? null,
      occurrenceId: occ.id,
      createdAt: ctx.nowIso,
      updatedAt: ctx.nowIso,
    }),
  )

  let usedCount = 0
  if (heldBookings.length > 0) {
    for (const held of heldBookings) {
      yield* database.query((db) =>
        db
          .update(bookings)
          .set({
            entitlementId,
            saleId: ctx.sale.id,
            confirmedAt: ctx.nowIso,
            heldUntil: null,
            updatedAt: ctx.nowIso,
          })
          .where(eq(bookings.id, held.id)),
      )
      yield* database.query((db) =>
        db.insert(entitlementUsages).values({
          id: crypto.randomUUID(),
          organizationId: ctx.organizationId,
          entitlementId,
          bookingId: held.id,
          usedAt: ctx.nowIso,
          createdAt: ctx.nowIso,
          updatedAt: ctx.nowIso,
        }),
      )
      usedCount += 1
    }
  } else {
    for (const attendee of finalAttendees) {
      const bookingId = crypto.randomUUID()
      yield* database.query((db) =>
        db.insert(bookings).values({
          id: bookingId,
          organizationId: ctx.organizationId,
          memberId: attendee.member_id ?? null,
          holderMemberId: ctx.sale.memberId,
          occurrenceId: occ.id,
          entitlementId,
          saleId: ctx.sale.id,
          bookedByUserId: ctx.actorUserId,
          confirmedAt: ctx.nowIso,
          guestName: attendee.member_id ? null : (attendee.guest_name ?? null),
          guestEmail: attendee.member_id ? null : (attendee.guest_email ?? null),
          createdAt: ctx.nowIso,
          updatedAt: ctx.nowIso,
        }),
      )
      yield* database.query((db) =>
        db.insert(entitlementUsages).values({
          id: crypto.randomUUID(),
          organizationId: ctx.organizationId,
          entitlementId,
          bookingId,
          usedAt: ctx.nowIso,
          createdAt: ctx.nowIso,
          updatedAt: ctx.nowIso,
        }),
      )
      usedCount += 1
    }
  }

  yield* database.query((db) =>
    db.update(entitlements).set({ usedCount, updatedAt: ctx.nowIso }).where(eq(entitlements.id, entitlementId)),
  )
})

export const fulfillSaleItems = Effect.fn('Sales.fulfillSaleItems')(function* (
  organizationId: string,
  saleId: string,
  options: {
    actorUserId: string | null
    earlyReason: string | null
    lineItemIds: string[] | null
    nowIso: string
  },
) {
  const database = yield* Database
  const sale = yield* requireSaleById(organizationId, saleId)

  const allLines = yield* database.query((db) =>
    db
      .select()
      .from(saleLineItems)
      .where(and(eq(saleLineItems.organizationId, organizationId), eq(saleLineItems.saleId, sale.id)))
      .orderBy(asc(saleLineItems.createdAt), asc(saleLineItems.id)),
  )

  const chosen = options.lineItemIds
    ? allLines.filter((line) => options.lineItemIds!.includes(line.id))
    : allLines
  if (options.lineItemIds && chosen.length !== new Set(options.lineItemIds).size) {
    return yield* apiError(404, 'not_found', 'A chosen item is not on this sale.')
  }

  let anyCreated = false
  for (const line of chosen) {
    const existingFulfillment = yield* database.query((db) =>
      db.select().from(fulfillments).where(eq(fulfillments.saleLineItemId, line.id)).limit(1),
    )
    if (existingFulfillment[0]) continue

    if (sale.voidedAt !== null) {
      return yield* apiError(422, 'sale_voided', 'This sale is void. Record a new sale instead.')
    }
    const balance = sale.totalMinor - sale.paidMinor
    const earlyReason = balance > 0 ? options.earlyReason?.trim() || null : null
    if (balance > 0 && !earlyReason) {
      return yield* apiError(
        422,
        'sale_not_paid',
        `The sale has an unpaid balance of ${balance}. Record full payment first.`,
      )
    }

    const terms = parseLineTerms(line.terms)
    const ctx: FulfillmentContext = {
      organizationId,
      sale,
      line,
      terms,
      actorUserId: options.actorUserId,
      earlyReason,
      balance,
      nowIso: options.nowIso,
    }

    if (terms.kind === 'membership') {
      yield* fulfillMembershipLine(ctx)
    } else if (terms.kind === 'ticket') {
      yield* fulfillTicketLine(ctx)
    } else {
      const fulfillmentId = yield* insertFulfillmentRecord(ctx, null)
      const grantEndsAt = addDaysIso(sale.purchasedAt, terms.duration_days ?? 30)
      yield* grantPurchaseBenefits(ctx, fulfillmentId, null, sale.purchasedAt, grantEndsAt)
    }

    anyCreated = true
  }

  return { created: anyCreated }
})

export const voidSaleRecord = Effect.fn('Sales.voidSaleRecord')(function* (
  organizationId: string,
  saleId: string,
  actorUserId: string,
  reason: string,
  nowIso: string,
) {
  const database = yield* Database
  const sale = yield* requireSaleById(organizationId, saleId)
  if (sale.voidedAt !== null) return

  const trimmed = reason.trim()
  if (!trimmed) {
    return yield* apiError(422, 'validation_failed', 'Sale is invalid.', { void_reason: ["can't be blank"] })
  }

  const delivered = yield* database.query((db) =>
    db
      .select({ id: fulfillments.id })
      .from(fulfillments)
      .innerJoin(
        saleLineItems,
        and(eq(saleLineItems.id, fulfillments.saleLineItemId), eq(saleLineItems.organizationId, organizationId)),
      )
      .where(and(eq(fulfillments.organizationId, organizationId), eq(saleLineItems.saleId, sale.id)))
      .limit(1),
  )
  if (delivered[0]) {
    return yield* apiError(422, 'sale_not_voidable', 'A fulfilled sale cannot be void. Revoke its access instead.')
  }

  const kept = sale.paidMinor - sale.refundedMinor
  if (kept > 0) {
    return yield* apiError(422, 'sale_not_voidable', `Refund the ${kept} kept on this sale before you void it.`)
  }

  yield* database.query((db) =>
    db
      .update(sales)
      .set({
        voidedAt: nowIso,
        voidedByUserId: actorUserId,
        voidReason: trimmed,
        updatedAt: nowIso,
      })
      .where(eq(sales.id, sale.id)),
  )
})

export const revokeSaleFulfillments = Effect.fn('Sales.revokeSaleFulfillments')(function* (
  organizationId: string,
  saleId: string,
  actorUserId: string,
  reason: string,
  nowIso: string,
) {
  const database = yield* Database
  yield* requireSaleById(organizationId, saleId)

  const trimmed = reason.trim()
  if (!trimmed) {
    return yield* apiError(422, 'validation_failed', 'Fulfillment is invalid.', { revoke_reason: ["can't be blank"] })
  }

  const saleFulfillments = yield* database.query((db) =>
    db
      .select({ fulfillment: fulfillments })
      .from(fulfillments)
      .innerJoin(
        saleLineItems,
        and(eq(saleLineItems.id, fulfillments.saleLineItemId), eq(saleLineItems.organizationId, organizationId)),
      )
      .where(and(eq(fulfillments.organizationId, organizationId), eq(saleLineItems.saleId, saleId))),
  )

  if (saleFulfillments.length === 0) {
    return yield* apiError(
      422,
      'sale_not_delivered',
      'This sale has not been fulfilled, so there is no access to revoke.',
    )
  }

  for (const { fulfillment } of saleFulfillments) {
    if (fulfillment.revokedAt !== null) continue
    yield* database.query((db) =>
      db
        .update(fulfillments)
        .set({
          revokedAt: nowIso,
          revokedByUserId: actorUserId,
          revokeReason: trimmed,
          updatedAt: nowIso,
        })
        .where(eq(fulfillments.id, fulfillment.id)),
    )

    yield* database.query((db) =>
      db
        .update(membershipPeriods)
        .set({ revokedAt: nowIso, updatedAt: nowIso })
        .where(and(eq(membershipPeriods.organizationId, organizationId), eq(membershipPeriods.fulfillmentId, fulfillment.id))),
    )

    const grantRows = yield* database.query((db) =>
      db
        .select()
        .from(benefitGrants)
        .where(and(eq(benefitGrants.organizationId, organizationId), eq(benefitGrants.fulfillmentId, fulfillment.id))),
    )

    for (const grant of grantRows) {
      const entRows = yield* database.query((db) =>
        db
          .select()
          .from(entitlements)
          .where(and(eq(entitlements.organizationId, organizationId), eq(entitlements.benefitGrantId, grant.id))),
      )

      yield* database.query((db) =>
        db
          .update(entitlements)
          .set({ revokedAt: nowIso, updatedAt: nowIso })
          .where(and(eq(entitlements.organizationId, organizationId), eq(entitlements.benefitGrantId, grant.id))),
      )

      for (const ent of entRows) {
        const futureBookings = yield* database.query((db) =>
          db
            .select({ booking: bookings })
            .from(bookings)
            .innerJoin(
              occurrences,
              and(eq(occurrences.id, bookings.occurrenceId), eq(occurrences.organizationId, organizationId)),
            )
            .where(
              and(
                eq(bookings.organizationId, organizationId),
                eq(bookings.entitlementId, ent.id),
                isNull(bookings.cancelledAt),
                gt(occurrences.startsAt, nowIso),
              ),
            ),
        )
        for (const { booking } of futureBookings) {
          yield* cancelBookingRecord(organizationId, booking, {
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
})
