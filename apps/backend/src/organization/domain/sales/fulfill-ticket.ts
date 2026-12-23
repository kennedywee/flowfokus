import { and, eq, isNull } from 'drizzle-orm'
import { Effect } from 'effect'
import { type AppBatchItem, Database } from '../../db/client.ts'
import { benefitGrants, bookings, checkouts, entitlements, entitlementUsages, occurrences } from '../../db/schema.ts'
import { apiError } from '../../../http/errors.ts'
import { countFillingBookings, releaseExpiredHoldForMember } from '../bookings/index.ts'
import { byStaffOrMember } from '../events/index.ts'
import { reportEvent } from '../objects/events.ts'
import { buildFulfillmentStatement, type FulfillmentContext } from './fulfill-shared.ts'

export const fulfillTicketLine = Effect.fn('Sales.fulfillTicketLine')(function* (ctx: FulfillmentContext) {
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

  const attendeeList = ctx.sale.attendees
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

  const fulfillmentId = crypto.randomUUID()
  const grantId = crypto.randomUUID()
  const entitlementId = crypto.randomUUID()
  const ticketBenefit = ctx.terms.benefits[0]
  const usedCount = heldBookings.length > 0 ? heldBookings.length : finalAttendees.length
  const added = heldBookings.length > 0 ? [] : finalAttendees.map((attendee) => ({ ...attendee, bookingId: crypto.randomUUID() }))

  yield* database.batch((db) => {
    const bookingStatements: AppBatchItem[] =
      heldBookings.length > 0
        ? heldBookings.flatMap((held) => [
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
            db.insert(entitlementUsages).values({
              id: crypto.randomUUID(),
              organizationId: ctx.organizationId,
              entitlementId,
              bookingId: held.id,
              usedAt: ctx.nowIso,
              createdAt: ctx.nowIso,
              updatedAt: ctx.nowIso,
            }),
          ])
        : added.flatMap(({ bookingId, ...attendee }) => {
            return [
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
              db.insert(entitlementUsages).values({
                id: crypto.randomUUID(),
                organizationId: ctx.organizationId,
                entitlementId,
                bookingId,
                usedAt: ctx.nowIso,
                createdAt: ctx.nowIso,
                updatedAt: ctx.nowIso,
              }),
            ]
          })

    return [
      buildFulfillmentStatement(db, ctx, fulfillmentId, null),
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
        usedCount,
        programIds: ticketBenefit?.program_ids ?? [],
        programKind: ticketBenefit?.program_kind ?? null,
        occurrenceId: occ.id,
        createdAt: ctx.nowIso,
        updatedAt: ctx.nowIso,
      }),
      ...bookingStatements,
    ]
  })
  const bookingIds = [...heldBookings.map(({ id }) => id), ...added.map(({ bookingId }) => bookingId)]
  const { organizationId: id, timezone, nowIso } = ctx
  const actor = byStaffOrMember(ctx.actorUserId, ctx.sale.memberId)
  yield* reportEvent({ id, timezone }, { kind: 'booking.confirmed', bookingIds }, { actor, nowIso })
})
