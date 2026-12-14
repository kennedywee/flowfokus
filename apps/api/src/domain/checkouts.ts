import { and, eq, isNull } from 'drizzle-orm'
import { DateTime, Effect } from 'effect'
import { Database } from '../db/client.ts'
import { bookings, checkouts, payments, programs, saleLineItems, sales } from '../db/schema.ts'
import {
  ApiEnv,
  isOnlinePaymentsEnabled,
  isTestPaymentsEnabled,
  type MemberRow,
  type OrganizationRow,
} from '../env.ts'
import { apiError } from '../http/errors.ts'
import { assertSameFingerprint, requestFingerprint } from '../http/idempotency.ts'
import { cancelBookingRecord, countFillingBookings, releaseExpiredHoldForMember } from './bookings.ts'
import { loadPriceWithProductAndVariant } from './queries.ts'
import {
  buildAttendeeEntries,
  fulfillSaleItems,
  resolveTicketOccurrence,
  snapshotPriceLine,
  takeSaleNumber,
} from './sales.ts'
import { loadCheckout } from './serializers.ts'

const CHECKOUT_HOLD_MINUTES = 30

export const requireMemberCheckout = Effect.fn('Checkouts.requireMemberCheckout')(function* (
  organizationId: string,
  memberId: string,
  checkoutId: string,
) {
  const database = yield* Database
  const rows = yield* database.query((db) =>
    db
      .select()
      .from(checkouts)
      .where(
        and(
          eq(checkouts.organizationId, organizationId),
          eq(checkouts.memberId, memberId),
          eq(checkouts.id, checkoutId),
        ),
      )
      .limit(1),
  )
  const checkout = rows[0]
  if (!checkout) return yield* apiError(404, 'not_found', 'The record was not found.')
  return checkout
})

export const completeCheckoutRecord = Effect.fn('Checkouts.completeCheckoutRecord')(function* (
  organizationId: string,
  checkout: typeof checkouts.$inferSelect,
  nowIso: string,
) {
  const database = yield* Database
  if (checkout.status === 'paid') return
  if (checkout.status === 'cancelled') {
    return yield* apiError(422, 'checkout_closed', 'This checkout was cancelled.')
  }
  if (checkout.expiresAt <= nowIso) {
    return yield* apiError(422, 'checkout_closed', 'This checkout expired. Start again.')
  }

  if (checkout.occurrenceId) {
    const heldRows = yield* database.query((db) =>
      db
        .select()
        .from(bookings)
        .where(
          and(
            eq(bookings.organizationId, organizationId),
            eq(bookings.checkoutId, checkout.id),
            isNull(bookings.confirmedAt),
            isNull(bookings.cancelledAt),
          ),
        ),
    )
    if (heldRows.length !== checkout.quantity) {
      return yield* apiError(
        422,
        'occurrence_unavailable',
        'The spots for this time are no longer held. Start again.',
      )
    }
  }

  const priceMatch = yield* loadPriceWithProductAndVariant(organizationId, checkout.priceId)
  if (!priceMatch) return yield* apiError(404, 'not_found', 'The record was not found.')

  const snapshot = yield* snapshotPriceLine(
    organizationId,
    priceMatch.price,
    priceMatch.product,
    priceMatch.variant,
    checkout.quantity,
  )
  const { sequence, number } = yield* takeSaleNumber(organizationId, nowIso)
  const saleId = crypto.randomUUID()
  const saleFp = yield* requestFingerprint({ checkout_id: checkout.id })

  yield* database.query((db) =>
    db.insert(sales).values({
      id: saleId,
      organizationId,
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
    }),
  )

  yield* database.query((db) =>
    db.insert(saleLineItems).values({
      id: crypto.randomUUID(),
      organizationId,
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
    }),
  )

  if (checkout.amountMinor > 0) {
    const payFp = yield* requestFingerprint({ provider: checkout.provider, reference: checkout.providerReference })
    yield* database.query((db) =>
      db.insert(payments).values({
        id: crypto.randomUUID(),
        organizationId,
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
      }),
    )
  }

  yield* database.query((db) =>
    db
      .update(checkouts)
      .set({ status: 'paid', saleId, completedAt: nowIso, updatedAt: nowIso })
      .where(eq(checkouts.id, checkout.id)),
  )

  yield* fulfillSaleItems(organizationId, saleId, {
    actorUserId: null,
    earlyReason: null,
    lineItemIds: null,
    nowIso,
  })
})

export const createMemberCheckout = Effect.fn('Checkouts.createMemberCheckout')(function* (
  organization: OrganizationRow,
  member: MemberRow,
  idempotencyKey: string,
  input: {
    priceId: string
    occurrenceId: string | null
    quantity: number
    attendeesRaw: unknown
  },
  now: DateTime.Utc,
) {
  const database = yield* Database
  const env = yield* ApiEnv
  const nowIso = DateTime.formatIso(now)
  const testPayments = isTestPaymentsEnabled(env)

  const fp = yield* requestFingerprint({
    member_id: member.id,
    price_id: input.priceId,
    occurrence_id: input.occurrenceId,
    quantity: input.quantity,
    attendees: input.attendeesRaw,
  })

  const existing = yield* database.query((db) =>
    db
      .select()
      .from(checkouts)
      .where(and(eq(checkouts.organizationId, organization.id), eq(checkouts.idempotencyKey, idempotencyKey)))
      .limit(1),
  )
  if (existing[0]) {
    yield* assertSameFingerprint(existing[0].requestFingerprint, fp)
    const data = yield* loadCheckout(organization.id, existing[0].id, nowIso, testPayments)
    return { data, created: false }
  }

  const match = yield* loadPriceWithProductAndVariant(organization.id, input.priceId)
  if (!match || !match.product.published) return yield* apiError(404, 'not_found', 'The record was not found.')
  if (!match.price.available || match.price.archivedAt !== null || match.variant.archivedAt !== null) {
    return yield* apiError(422, 'price_unavailable', 'This price is archived or not available for new sales.')
  }

  const occurrence = yield* resolveTicketOccurrence(
    organization.id,
    match.product.kind,
    match.variant.id,
    input.occurrenceId,
    nowIso,
  )
  if (occurrence) {
    const prog = yield* database.query((db) =>
      db.select({ published: programs.published }).from(programs).where(eq(programs.id, occurrence.programId)).limit(1),
    )
    if (!prog[0]?.published) return yield* apiError(404, 'not_found', 'The record was not found.')
  }

  if (!occurrence && (input.quantity !== 1 || (Array.isArray(input.attendeesRaw) && input.attendeesRaw.length > 0))) {
    return yield* apiError(422, 'attendees_invalid', 'Only a ticket can buy several spots.')
  }
  const attendeeList = occurrence ? yield* buildAttendeeEntries(member, input.quantity, input.attendeesRaw, false) : []
  const amountMinor = match.price.amountMinor * (occurrence ? input.quantity : 1)
  const free = amountMinor === 0
  if (!free && !isOnlinePaymentsEnabled(env)) {
    return yield* apiError(503, 'payments_unavailable', 'Online payments are not configured.')
  }

  if (occurrence) {
    for (const attendee of attendeeList) {
      if (attendee.member_id) {
        const live = yield* releaseExpiredHoldForMember(organization.id, occurrence.id, attendee.member_id, nowIso)
        if (live) return yield* apiError(422, 'booking_not_allowed', 'You already have a spot at this time.')
      }
    }
    const taken = yield* countFillingBookings(organization.id, occurrence.id, nowIso)
    const left = occurrence.capacity - taken
    if (left <= 0) return yield* apiError(422, 'occurrence_full', 'This time is full.')
    if (attendeeList.length > left) {
      return yield* apiError(
        422,
        'occurrence_full',
        `Only ${left} ${left === 1 ? 'spot is' : 'spots are'} left at this time.`,
      )
    }
  }

  const checkoutId = crypto.randomUUID()
  const expiresAt = DateTime.formatIso(DateTime.add(now, { minutes: CHECKOUT_HOLD_MINUTES }))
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
    quantity: occurrence ? input.quantity : 1,
    attendees: JSON.stringify(attendeeList),
    createdAt: nowIso,
    updatedAt: nowIso,
  }
  yield* database.query((db) => db.insert(checkouts).values(checkoutRow))

  if (occurrence) {
    for (const attendee of attendeeList) {
      yield* database.query((db) =>
        db.insert(bookings).values({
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
        }),
      )
    }
  }

  if (free) {
    const inserted = yield* database.query((db) =>
      db.select().from(checkouts).where(eq(checkouts.id, checkoutId)).limit(1),
    )
    if (inserted[0]) yield* completeCheckoutRecord(organization.id, inserted[0], nowIso)
  }

  const data = yield* loadCheckout(organization.id, checkoutId, nowIso, testPayments)
  return { data, created: true }
})

export const cancelMemberCheckout = Effect.fn('Checkouts.cancelMemberCheckout')(function* (
  organizationId: string,
  memberId: string,
  checkoutId: string,
  nowIso: string,
) {
  const database = yield* Database
  const env = yield* ApiEnv
  const checkout = yield* requireMemberCheckout(organizationId, memberId, checkoutId)
  if (checkout.status === 'paid') {
    return yield* apiError(422, 'checkout_closed', 'This checkout is already paid.')
  }

  if (checkout.status !== 'cancelled') {
    yield* database.query((db) =>
      db.update(checkouts).set({ status: 'cancelled', updatedAt: nowIso }).where(eq(checkouts.id, checkout.id)),
    )
    const heldRows = yield* database.query((db) =>
      db
        .select()
        .from(bookings)
        .where(and(eq(bookings.organizationId, organizationId), eq(bookings.checkoutId, checkout.id))),
    )
    for (const b of heldRows) {
      yield* cancelBookingRecord(organizationId, b, {
        actorUserId: null,
        reason: 'The checkout was cancelled.',
        nowIso,
        returnUse: false,
        force: true,
      })
    }
  }

  return yield* loadCheckout(organizationId, checkout.id, nowIso, isTestPaymentsEnabled(env))
})
