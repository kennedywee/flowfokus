import type { Schemas } from '@flowfokus/api'
import { and, desc, eq, isNotNull, isNull, or } from 'drizzle-orm'
import { type Context, Hono } from 'hono'
import {
  bookings,
  checkouts,
  locations,
  memberLinkCodes,
  members,
  occurrences,
  payments,
  prices,
  products,
  productVariants,
  programs,
  saleLineItems,
  sales,
} from '../db/schema.ts'
import type { AppContext } from '../env.ts'
import { isOnlinePaymentsEnabled, isTestPaymentsEnabled } from '../env.ts'
import {
  getActor,
  getMember,
  getStaffOrganization,
  requireMember,
  requireMemberUser,
} from '../http/auth.ts'
import { ApiError } from '../http/errors.ts'
import {
  assertSameFingerprint,
  readJsonObject,
  requestFingerprint,
  requireIdempotencyKey,
} from '../http/idempotency.ts'
import {
  bookMemberWithEntitlement,
  cancelBookingRecord,
  countFillingBookings,
  getMemberRightsForOccurrence,
  loadProgramHostsMap,
  loadTicketPricesForProgram,
  releaseExpiredHoldForMember,
} from '../domain/bookings.ts'
import {
  buildAttendeeEntries,
  fulfillSaleItems,
  resolveTicketOccurrence,
  snapshotPriceLine,
  takeSaleNumber,
} from '../domain/sales.ts'
import {
  loadCheckout,
  loadMemberDetail,
  serializeBookings,
  toProgramKind,
} from '../domain/serializers.ts'
import { digestLinkCode } from './staff-members.ts'

const CHECKOUT_HOLD_MS = 30 * 60_000

async function completeCheckoutRecord(
  c: Context<AppContext>,
  checkout: typeof checkouts.$inferSelect,
  nowIso: string,
): Promise<void> {
  const db = c.get('db')
  const organization = getStaffOrganization(c)
  if (checkout.status === 'paid') return
  if (checkout.status === 'cancelled') {
    throw new ApiError(422, 'checkout_closed', 'This checkout was cancelled.')
  }
  if (checkout.expiresAt <= nowIso) {
    throw new ApiError(422, 'checkout_closed', 'This checkout expired. Start again.')
  }

  if (checkout.occurrenceId) {
    const heldRows = await db
      .select()
      .from(bookings)
      .where(
        and(
          eq(bookings.organizationId, organization.id),
          eq(bookings.checkoutId, checkout.id),
          isNull(bookings.confirmedAt),
          isNull(bookings.cancelledAt),
        ),
      )
    if (heldRows.length !== checkout.quantity) {
      throw new ApiError(422, 'occurrence_unavailable', 'The spots for this time are no longer held. Start again.')
    }
  }

  const priceRows = await db
    .select({ price: prices, product: products, variant: productVariants })
    .from(prices)
    .innerJoin(products, and(eq(products.id, prices.productId), eq(products.organizationId, organization.id)))
    .innerJoin(
      productVariants,
      and(eq(productVariants.id, prices.variantId), eq(productVariants.organizationId, organization.id)),
    )
    .where(and(eq(prices.organizationId, organization.id), eq(prices.id, checkout.priceId)))
    .limit(1)
  const priceMatch = priceRows[0]
  if (!priceMatch) throw new ApiError(404, 'not_found', 'The record was not found.')

  const snapshot = await snapshotPriceLine(
    db,
    organization.id,
    priceMatch.price,
    priceMatch.product,
    priceMatch.variant,
    checkout.quantity,
  )
  const { sequence, number } = await takeSaleNumber(db, organization.id, nowIso)
  const saleId = crypto.randomUUID()
  const saleFp = await requestFingerprint({ checkout_id: checkout.id })

  await db.insert(sales).values({
    id: saleId,
    organizationId: organization.id,
    memberId: checkout.memberId,
    locationId: null,
    createdByUserId: null,
    currency: checkout.currency,
    totalMinor: checkout.amountMinor,
    paidMinor: checkout.amountMinor,
    refundedMinor: 0,
    purchasedAt: nowIso,
    idempotencyKey: `checkout-${checkout.id}`,
    requestFingerprint: saleFp,
    channel: 'online',
    occurrenceId: checkout.occurrenceId,
    attendees: checkout.attendees,
    numberSequence: sequence,
    number,
    createdAt: nowIso,
    updatedAt: nowIso,
  })

  await db.insert(saleLineItems).values({
    id: crypto.randomUUID(),
    organizationId: organization.id,
    saleId,
    priceId: snapshot.priceId,
    productId: snapshot.productId,
    variantId: snapshot.variantId,
    productName: snapshot.productName,
    variantName: snapshot.variantName,
    priceLabel: snapshot.priceLabel,
    quantity: snapshot.quantity,
    unitAmountMinor: snapshot.unitAmountMinor,
    totalMinor: snapshot.totalMinor,
    currency: snapshot.currency,
    terms: JSON.stringify(snapshot.terms),
    createdAt: nowIso,
    updatedAt: nowIso,
  })

  if (checkout.amountMinor > 0) {
    const payFp = await requestFingerprint({ provider: checkout.provider, reference: checkout.providerReference })
    await db.insert(payments).values({
      id: crypto.randomUUID(),
      organizationId: organization.id,
      saleId,
      recordedByUserId: null,
      amountMinor: checkout.amountMinor,
      currency: checkout.currency,
      paymentMethod: 'online',
      provider: checkout.provider,
      reference: checkout.providerReference,
      receivedAt: nowIso,
      idempotencyKey: `${checkout.provider}-${checkout.providerReference}`,
      requestFingerprint: payFp,
      createdAt: nowIso,
      updatedAt: nowIso,
    })
  }

  await db
    .update(checkouts)
    .set({ status: 'paid', saleId, completedAt: nowIso, updatedAt: nowIso })
    .where(eq(checkouts.id, checkout.id))

  await fulfillSaleItems(db, organization.id, saleId, {
    actorUserId: null,
    earlyReason: null,
    lineItemIds: null,
    nowIso,
  })
}

export const memberRoutes = new Hono<AppContext>()

memberRoutes.post('/link', requireMemberUser, async (c) => {
  const db = c.get('db')
  const organization = getStaffOrganization(c)
  const user = getActor(c)
  const body = await readJsonObject(c)
  const code = typeof body.code === 'string' ? body.code : ''
  const nowIso = c.get('now').toISOString()

  const secret = c.env.WORKER_SECRET || 'flowfokus-member-link-local-secret'
  const digest = await digestLinkCode(code, secret)

  const codeRows = await db
    .select()
    .from(memberLinkCodes)
    .where(and(eq(memberLinkCodes.organizationId, organization.id), eq(memberLinkCodes.codeDigest, digest)))
    .limit(1)
  const record = codeRows[0]
  if (!record || record.usedAt !== null || record.expiresAt <= nowIso) {
    throw new ApiError(422, 'link_code_invalid', 'This code is not valid or has expired. Ask the front desk for a new code.')
  }

  const memberRows = await db
    .select()
    .from(members)
    .where(and(eq(members.organizationId, organization.id), eq(members.id, record.memberId)))
    .limit(1)
  const member = memberRows[0]
  if (!member) {
    throw new ApiError(422, 'link_code_invalid', 'This code is not valid or has expired. Ask the front desk for a new code.')
  }
  if (member.userId) {
    throw new ApiError(422, 'member_already_linked', 'This member record is already linked to another sign-in. Ask the front desk.')
  }

  const alreadyLinked = await db
    .select({ id: members.id })
    .from(members)
    .where(and(eq(members.organizationId, organization.id), eq(members.userId, user.id)))
    .limit(1)
  if (alreadyLinked[0]) {
    throw new ApiError(422, 'member_already_linked', `Your sign-in is already linked to a member of ${organization.name}.`)
  }

  await db
    .update(members)
    .set({ userId: user.id, updatedAt: nowIso })
    .where(eq(members.id, member.id))
  await db
    .update(memberLinkCodes)
    .set({ usedAt: nowIso, usedByUserId: user.id, updatedAt: nowIso })
    .where(eq(memberLinkCodes.id, record.id))

  const { account } = await loadMemberDetail(db, organization.id, { ...member, userId: user.id }, nowIso)
  return c.json({ data: account }, 201)
})

memberRoutes.get('/profile', requireMember, (c) => {
  const member = getMember(c)
  const data: Schemas['Member'] = {
    id: member.id,
    name: member.name,
    email: member.email,
    created_at: member.createdAt,
  }
  return c.json({ data })
})

memberRoutes.get('/account', requireMember, async (c) => {
  const organization = getStaffOrganization(c)
  const member = getMember(c)
  const { account } = await loadMemberDetail(c.get('db'), organization.id, member, c.get('now').toISOString())
  return c.json({ data: account })
})

memberRoutes.get('/occurrences/:id', requireMember, async (c) => {
  const db = c.get('db')
  const organization = getStaffOrganization(c)
  const member = getMember(c)
  const occurrenceId = c.req.param('id')
  const nowIso = c.get('now').toISOString()

  const rows = await db
    .select({ occurrence: occurrences, program: programs, location: locations })
    .from(occurrences)
    .innerJoin(
      programs,
      and(
        eq(programs.id, occurrences.programId),
        eq(programs.organizationId, organization.id),
        eq(programs.published, true),
      ),
    )
    .innerJoin(locations, and(eq(locations.id, programs.locationId), eq(locations.organizationId, organization.id)))
    .where(and(eq(occurrences.organizationId, organization.id), eq(occurrences.id, occurrenceId)))
    .limit(1)
  const match = rows[0]
  if (!match) throw new ApiError(404, 'not_found', 'The record was not found.')

  const currentBookingRow = await releaseExpiredHoldForMember(db, organization.id, occurrenceId, member.id, nowIso)
  const [rights, ticketPrices, hostsMap, taken] = await Promise.all([
    getMemberRightsForOccurrence(db, organization.id, member.id, match.occurrence, match.program, nowIso),
    loadTicketPricesForProgram(db, organization.id, match.program.id),
    loadProgramHostsMap(db, organization.id),
    countFillingBookings(db, organization.id, occurrenceId, nowIso),
  ])

  const hosts = hostsMap.get(match.program.id) ?? []
  const spotsLeft = Math.max(match.occurrence.capacity - taken, 0)
  const cancelled = match.occurrence.cancelledAt !== null
  const serializedCurrent = currentBookingRow
    ? (await serializeBookings(db, organization.id, [currentBookingRow], nowIso)).member[0] ?? null
    : null

  const data: Schemas['MemberBookingOptions'] = {
    occurrence: {
      id: match.occurrence.id,
      program_id: match.occurrence.programId,
      starts_at: match.occurrence.startsAt,
      ends_at: match.occurrence.endsAt,
      capacity: match.occurrence.capacity,
      spots_left: spotsLeft,
      bookable: !cancelled && match.occurrence.startsAt > nowIso && spotsLeft > 0,
      cancelled,
    },
    program: {
      id: match.program.id,
      name: match.program.name,
      description: match.program.description,
      kind: toProgramKind(match.program.kind) ?? 'group_class',
      location_name: match.location.name,
      duration_minutes: match.program.durationMinutes,
      host_name: hosts.length > 0 ? hosts.map((h) => h.name).join(', ') : null,
    },
    rights,
    ticket_prices: ticketPrices,
    booking: serializedCurrent,
  }
  return c.json({ data })
})

memberRoutes.get('/bookings', requireMember, async (c) => {
  const db = c.get('db')
  const organization = getStaffOrganization(c)
  const member = getMember(c)
  const nowIso = c.get('now').toISOString()

  const rows = await db
    .select()
    .from(bookings)
    .where(
      and(
        eq(bookings.organizationId, organization.id),
        isNotNull(bookings.confirmedAt),
        or(eq(bookings.memberId, member.id), eq(bookings.holderMemberId, member.id)),
      ),
    )
    .orderBy(desc(bookings.createdAt))

  const serialized = await serializeBookings(db, organization.id, rows, nowIso)
  return c.json({ data: serialized.member })
})

memberRoutes.post('/bookings', requireMember, async (c) => {
  const db = c.get('db')
  const organization = getStaffOrganization(c)
  const member = getMember(c)
  const body = await readJsonObject(c)
  const occurrenceId = typeof body.occurrence_id === 'string' ? body.occurrence_id : ''
  const entitlementId = typeof body.entitlement_id === 'string' ? body.entitlement_id : ''
  if (!occurrenceId || !entitlementId) {
    throw new ApiError(400, 'bad_request', 'occurrence_id and entitlement_id are required.')
  }

  const publishedOcc = await db
    .select({ id: occurrences.id })
    .from(occurrences)
    .innerJoin(
      programs,
      and(
        eq(programs.id, occurrences.programId),
        eq(programs.organizationId, organization.id),
        eq(programs.published, true),
      ),
    )
    .where(and(eq(occurrences.organizationId, organization.id), eq(occurrences.id, occurrenceId)))
    .limit(1)
  if (!publishedOcc[0]) throw new ApiError(404, 'not_found', 'The record was not found.')

  const nowIso = c.get('now').toISOString()
  const { bookingId, created } = await bookMemberWithEntitlement(
    db,
    organization,
    member,
    occurrenceId,
    entitlementId,
    null,
    nowIso,
  )

  const bookingRows = await db.select().from(bookings).where(eq(bookings.id, bookingId)).limit(1)
  const serialized = await serializeBookings(db, organization.id, bookingRows, nowIso)
  return c.json({ data: serialized.member[0] }, created ? 201 : 200)
})

memberRoutes.post('/bookings/:id/cancel', requireMember, async (c) => {
  const db = c.get('db')
  const organization = getStaffOrganization(c)
  const member = getMember(c)
  const bookingId = c.req.param('id')

  const rows = await db
    .select()
    .from(bookings)
    .where(
      and(
        eq(bookings.organizationId, organization.id),
        eq(bookings.holderMemberId, member.id),
        eq(bookings.id, bookingId),
      ),
    )
    .limit(1)
  const booking = rows[0]
  if (!booking) throw new ApiError(404, 'not_found', 'The record was not found.')

  const nowIso = c.get('now').toISOString()
  await cancelBookingRecord(db, organization.id, booking, {
    actorUserId: null,
    reason: 'Cancelled by the member.',
    nowIso,
    returnUse: true,
    byMember: true,
    force: false,
  })

  const updated = await db.select().from(bookings).where(eq(bookings.id, booking.id)).limit(1)
  const serialized = await serializeBookings(db, organization.id, updated, nowIso)
  return c.json({ data: serialized.member[0] })
})

memberRoutes.post('/checkouts', requireMember, async (c) => {
  const db = c.get('db')
  const organization = getStaffOrganization(c)
  const member = getMember(c)
  const idempotencyKey = requireIdempotencyKey(c)
  const body = await readJsonObject(c)
  const priceId = typeof body.price_id === 'string' ? body.price_id : ''
  const occurrenceId = typeof body.occurrence_id === 'string' && body.occurrence_id.trim() ? body.occurrence_id.trim() : null
  const quantity = typeof body.quantity === 'number' ? body.quantity : 1
  const attendeesRaw = 'attendees' in body ? body.attendees : null

  if (!priceId) throw new ApiError(400, 'bad_request', 'price_id is required.')

  const fp = await requestFingerprint({
    member_id: member.id,
    price_id: priceId,
    occurrence_id: occurrenceId,
    quantity,
    attendees: attendeesRaw,
  })
  const now = c.get('now')
  const nowIso = now.toISOString()
  const testPayments = isTestPaymentsEnabled(c.env)

  const existing = await db
    .select()
    .from(checkouts)
    .where(and(eq(checkouts.organizationId, organization.id), eq(checkouts.idempotencyKey, idempotencyKey)))
    .limit(1)
  if (existing[0]) {
    assertSameFingerprint(existing[0].requestFingerprint, fp)
    const data = await loadCheckout(db, organization.id, existing[0].id, nowIso, testPayments)
    return c.json({ data }, 200)
  }

  const priceRows = await db
    .select({ price: prices, product: products, variant: productVariants })
    .from(prices)
    .innerJoin(products, and(eq(products.id, prices.productId), eq(products.organizationId, organization.id)))
    .innerJoin(
      productVariants,
      and(eq(productVariants.id, prices.variantId), eq(productVariants.organizationId, organization.id)),
    )
    .where(and(eq(prices.organizationId, organization.id), eq(prices.id, priceId)))
    .limit(1)
  const match = priceRows[0]
  if (!match || !match.product.published) throw new ApiError(404, 'not_found', 'The record was not found.')
  if (!match.price.available || match.price.archivedAt !== null || match.variant.archivedAt !== null) {
    throw new ApiError(422, 'price_unavailable', 'This price is archived or not available for new sales.')
  }

  const occurrence = await resolveTicketOccurrence(
    db,
    organization.id,
    match.product.kind,
    match.variant.id,
    occurrenceId,
    nowIso,
  )
  if (occurrence) {
    const prog = await db
      .select({ published: programs.published })
      .from(programs)
      .where(eq(programs.id, occurrence.programId))
      .limit(1)
    if (!prog[0]?.published) throw new ApiError(404, 'not_found', 'The record was not found.')
  }

  if (!occurrence && (quantity !== 1 || (Array.isArray(attendeesRaw) && attendeesRaw.length > 0))) {
    throw new ApiError(422, 'attendees_invalid', 'Only a ticket can buy several spots.')
  }
  const attendeeList = occurrence ? buildAttendeeEntries(member, quantity, attendeesRaw, false) : []
  const amountMinor = match.price.amountMinor * (occurrence ? quantity : 1)
  const free = amountMinor === 0
  if (!free && !isOnlinePaymentsEnabled(c.env)) {
    throw new ApiError(503, 'payments_unavailable', 'Online payments are not configured.')
  }

  if (occurrence) {
    for (const attendee of attendeeList) {
      if (attendee.member_id) {
        const live = await releaseExpiredHoldForMember(db, organization.id, occurrence.id, attendee.member_id, nowIso)
        if (live) throw new ApiError(422, 'booking_not_allowed', 'You already have a spot at this time.')
      }
    }
    const taken = await countFillingBookings(db, organization.id, occurrence.id, nowIso)
    const left = occurrence.capacity - taken
    if (left <= 0) throw new ApiError(422, 'occurrence_full', 'This time is full.')
    if (attendeeList.length > left) {
      throw new ApiError(422, 'occurrence_full', `Only ${left} ${left === 1 ? 'spot is' : 'spots are'} left at this time.`)
    }
  }

  const checkoutId = crypto.randomUUID()
  const expiresAt = new Date(now.getTime() + CHECKOUT_HOLD_MS).toISOString()
  const provider = free ? 'free' : testPayments ? 'test' : 'online'
  const providerReference = `${provider}_${crypto.randomUUID().replace(/-/g, '').slice(0, 24)}`

  const checkoutRow: typeof checkouts.$inferInsert = {
    id: checkoutId,
    organizationId: organization.id,
    memberId: member.id,
    priceId: match.price.id,
    occurrenceId: occurrence?.id ?? null,
    amountMinor,
    currency: match.price.currency,
    provider,
    providerReference,
    status: 'open',
    expiresAt,
    idempotencyKey,
    requestFingerprint: fp,
    quantity: occurrence ? quantity : 1,
    attendees: JSON.stringify(attendeeList),
    createdAt: nowIso,
    updatedAt: nowIso,
  }
  await db.insert(checkouts).values(checkoutRow)

  if (occurrence) {
    for (const attendee of attendeeList) {
      await db.insert(bookings).values({
        id: crypto.randomUUID(),
        organizationId: organization.id,
        memberId: attendee.member_id ?? null,
        holderMemberId: member.id,
        occurrenceId: occurrence.id,
        checkoutId,
        heldUntil: expiresAt,
        guestName: attendee.member_id ? null : (attendee.guest_name ?? null),
        guestEmail: attendee.member_id ? null : (attendee.guest_email ?? null),
        createdAt: nowIso,
        updatedAt: nowIso,
      })
    }
  }

  if (free) {
    const inserted = await db.select().from(checkouts).where(eq(checkouts.id, checkoutId)).limit(1)
    if (inserted[0]) await completeCheckoutRecord(c, inserted[0], nowIso)
  }

  const data = await loadCheckout(db, organization.id, checkoutId, nowIso, testPayments)
  return c.json({ data }, 201)
})

memberRoutes.get('/checkouts/:id', requireMember, async (c) => {
  const db = c.get('db')
  const organization = getStaffOrganization(c)
  const member = getMember(c)
  const checkoutId = c.req.param('id')

  const rows = await db
    .select({ id: checkouts.id })
    .from(checkouts)
    .where(
      and(
        eq(checkouts.organizationId, organization.id),
        eq(checkouts.memberId, member.id),
        eq(checkouts.id, checkoutId),
      ),
    )
    .limit(1)
  if (!rows[0]) throw new ApiError(404, 'not_found', 'The record was not found.')

  const data = await loadCheckout(db, organization.id, checkoutId, c.get('now').toISOString(), isTestPaymentsEnabled(c.env))
  return c.json({ data })
})

memberRoutes.post('/checkouts/:id/cancel', requireMember, async (c) => {
  const db = c.get('db')
  const organization = getStaffOrganization(c)
  const member = getMember(c)
  const checkoutId = c.req.param('id')

  const rows = await db
    .select()
    .from(checkouts)
    .where(
      and(
        eq(checkouts.organizationId, organization.id),
        eq(checkouts.memberId, member.id),
        eq(checkouts.id, checkoutId),
      ),
    )
    .limit(1)
  const checkout = rows[0]
  if (!checkout) throw new ApiError(404, 'not_found', 'The record was not found.')
  if (checkout.status === 'paid') {
    throw new ApiError(422, 'checkout_closed', 'This checkout is already paid.')
  }

  const nowIso = c.get('now').toISOString()
  if (checkout.status !== 'cancelled') {
    await db
      .update(checkouts)
      .set({ status: 'cancelled', updatedAt: nowIso })
      .where(eq(checkouts.id, checkout.id))
    const heldRows = await db
      .select()
      .from(bookings)
      .where(and(eq(bookings.organizationId, organization.id), eq(bookings.checkoutId, checkout.id)))
    for (const b of heldRows) {
      await cancelBookingRecord(db, organization.id, b, {
        actorUserId: null,
        reason: 'The checkout was cancelled.',
        nowIso,
        returnUse: false,
        force: true,
      })
    }
  }

  const data = await loadCheckout(db, organization.id, checkout.id, nowIso, isTestPaymentsEnabled(c.env))
  return c.json({ data })
})

memberRoutes.post('/checkouts/:id/test_payment', requireMember, async (c) => {
  const db = c.get('db')
  const organization = getStaffOrganization(c)
  const member = getMember(c)
  const checkoutId = c.req.param('id')

  const rows = await db
    .select()
    .from(checkouts)
    .where(
      and(
        eq(checkouts.organizationId, organization.id),
        eq(checkouts.memberId, member.id),
        eq(checkouts.id, checkoutId),
      ),
    )
    .limit(1)
  const checkout = rows[0]
  if (!checkout) throw new ApiError(404, 'not_found', 'The record was not found.')

  const testPayments = isTestPaymentsEnabled(c.env)
  if (!testPayments || checkout.provider !== 'test') {
    throw new ApiError(404, 'not_found', 'Test payments are not available.')
  }

  const nowIso = c.get('now').toISOString()
  await completeCheckoutRecord(c, checkout, nowIso)
  const data = await loadCheckout(db, organization.id, checkout.id, nowIso, testPayments)
  return c.json({ data })
})
