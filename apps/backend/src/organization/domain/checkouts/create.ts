import { and, eq } from 'drizzle-orm'
import { DateTime, Effect } from 'effect'
import { Database, transact } from '../../db/client.ts'
import { bookings, checkouts, programs } from '../../db/schema.ts'
import type { OrganizationRow } from '../../../directory/schema.ts'
import { ApiEnv, isOnlinePaymentsEnabled, isTestPaymentsEnabled } from '../../../env.ts'
import type { MemberRow } from '../../db/schema.ts'
import { apiError } from '../../../http/errors.ts'
import { assertSameFingerprint, requestFingerprint } from '../../../http/idempotency.ts'
import { enqueueJob } from '../../jobs/queue.ts'
import { countFillingBookings, releaseExpiredHoldForMember } from '../bookings/index.ts'
import { recordBookingAnswers } from '../forms/index.ts'
import { loadPriceWithProductAndVariant } from '../queries.ts'
import { buildAttendeeEntries, resolveTicketOccurrence } from '../sales/index.ts'
import { loadCheckout } from '../serializers/index.ts'
import { completeCheckoutRecord } from './complete.ts'

const CHECKOUT_HOLD_MINUTES = 30

export const createMemberCheckout = Effect.fn('Checkouts.createMemberCheckout')(function* (
  organization: OrganizationRow,
  member: MemberRow,
  idempotencyKey: string,
  input: {
    priceId: string
    occurrenceId: string | null
    quantity: number
    attendeesRaw: unknown
    answersRaw: unknown
    hasForms: boolean
  },
  now: DateTime.Utc,
) {
  const database = yield* Database
  const env = yield* ApiEnv
  const nowIso = DateTime.formatIso(now)
  const testPayments = isTestPaymentsEnabled(env)

  const fp = requestFingerprint({
    member_id: member.id,
    price_id: input.priceId,
    occurrence_id: input.occurrenceId,
    quantity: input.quantity,
    attendees: input.attendeesRaw,
    answers: input.answersRaw,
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
    const data = yield* loadCheckout(organization.id, existing[0].id, nowIso)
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
    if (occurrence.startsAt <= nowIso) {
      return yield* apiError(422, 'occurrence_unavailable', 'This time has already started.')
    }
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
    attendees: attendeeList,
    createdAt: nowIso,
    updatedAt: nowIso,
  }
  const heldBookings = occurrence
    ? attendeeList.map((attendee): typeof bookings.$inferInsert => ({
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
      }))
    : []
  yield* database.batch((db) => [
    db.insert(checkouts).values(checkoutRow),
    ...heldBookings.map((booking) => db.insert(bookings).values(booking)),
  ])

  if (occurrence) {
    yield* enqueueJob(
      organization.id,
      { kind: 'release_checkout_hold', subjectId: checkoutId, runAt: expiresAt },
      nowIso,
    )
    if (input.hasForms) {
      yield* recordBookingAnswers(
        {
          organizationId: organization.id,
          memberId: member.id,
          programId: occurrence.programId,
          bookingIds: heldBookings.map((booking) => booking.id),
        },
        input.answersRaw,
        nowIso,
      )
    }
  }

  if (free) {
    const inserted = yield* database.query((db) =>
      db.select().from(checkouts).where(eq(checkouts.id, checkoutId)).limit(1),
    )
    if (inserted[0]) yield* completeCheckoutRecord(organization.id, inserted[0], nowIso)
  }

  const data = yield* loadCheckout(organization.id, checkoutId, nowIso)
  return { data, created: true }
}, transact)
