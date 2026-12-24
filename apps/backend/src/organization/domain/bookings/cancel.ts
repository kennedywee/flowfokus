import { and, eq, exists, inArray, isNotNull, isNull, sql } from 'drizzle-orm'
import { Effect } from 'effect'
import { type AppBatchItem, type AppDb, Database, transact } from '../../db/client.ts'
import { type BookingRow, bookings, entitlements, entitlementUsages, occurrences } from '../../db/schema.ts'
import type { OrganizationRow } from '../../../directory/schema.ts'
import { apiError } from '../../../http/errors.ts'
import { byStaff } from '../events/index.ts'
import { reportEvent } from '../objects/events.ts'

type EntitlementUsageRow = typeof entitlementUsages.$inferSelect

export function buildCancelStatements(
  db: AppDb,
  booking: BookingRow,
  usage: EntitlementUsageRow | undefined,
  options: { actorUserId: string | null; reason: string; nowIso: string },
): AppBatchItem[] {
  return [
    db
      .update(bookings)
      .set({
        cancelledAt: options.nowIso,
        cancelReason: options.reason || 'Cancelled.',
        cancelledByUserId: options.actorUserId,
        updatedAt: options.nowIso,
      })
      .where(and(eq(bookings.id, booking.id), isNull(bookings.cancelledAt))),
    ...(usage
      ? [
          db
            .update(entitlements)
            .set({ usedCount: sql`max(${entitlements.usedCount} - 1, 0)`, updatedAt: options.nowIso })
            .where(
              and(
                eq(entitlements.id, usage.entitlementId),
                exists(
                  db
                    .select({ id: entitlementUsages.id })
                    .from(entitlementUsages)
                    .where(and(eq(entitlementUsages.id, usage.id), isNull(entitlementUsages.returnedAt))),
                ),
              ),
            ),
          db
            .update(entitlementUsages)
            .set({ returnedAt: options.nowIso, updatedAt: options.nowIso })
            .where(and(eq(entitlementUsages.id, usage.id), isNull(entitlementUsages.returnedAt))),
        ]
      : []),
  ]
}

export const loadReturnableUsages = Effect.fnUntraced(function* (
  organizationId: string,
  candidates: readonly BookingRow[],
) {
  const bookingIds = candidates
    .filter((booking) => booking.confirmedAt !== null && booking.attendedAt === null)
    .map((booking) => booking.id)
  if (bookingIds.length === 0) return new Map<string, EntitlementUsageRow>()
  const database = yield* Database
  const rows = yield* database.query((db) =>
    db
      .select()
      .from(entitlementUsages)
      .where(
        and(
          eq(entitlementUsages.organizationId, organizationId),
          inArray(entitlementUsages.bookingId, bookingIds),
          isNull(entitlementUsages.returnedAt),
        ),
      ),
  )
  return new Map(rows.map((usage) => [usage.bookingId, usage]))
})

export const cancelOccurrenceRecord = Effect.fn('Bookings.cancelOccurrenceRecord')(function* (
  organization: Pick<OrganizationRow, 'id' | 'timezone'>,
  occurrenceId: string,
  actorUserId: string,
  reason: string,
  nowIso: string,
) {
  const { id: organizationId } = organization
  const database = yield* Database
  const [occurrence] = yield* database.query((db) =>
    db
      .select()
      .from(occurrences)
      .where(and(eq(occurrences.organizationId, organizationId), eq(occurrences.id, occurrenceId)))
      .limit(1),
  )
  if (!occurrence) return yield* apiError(404, 'not_found', 'The record was not found.')
  if (occurrence.cancelledAt !== null) return false
  const trimmed = reason.trim()
  if (!trimmed) {
    return yield* apiError(422, 'validation_failed', 'Occurrence is invalid.', { cancel_reason: ["can't be blank"] })
  }
  const cancelReason = `The time was cancelled: ${trimmed}`

  const liveBooking = and(
    eq(bookings.organizationId, organizationId),
    eq(bookings.occurrenceId, occurrence.id),
    isNull(bookings.cancelledAt),
  )
  const confirmed = yield* database.query((db) =>
    db.select({ id: bookings.id }).from(bookings).where(and(liveBooking, isNotNull(bookings.confirmedAt))),
  )
  yield* database.batch((db) => {
    const returnableBookingIds = db
      .select({ id: bookings.id })
      .from(bookings)
      .where(and(liveBooking, isNotNull(bookings.confirmedAt), isNull(bookings.attendedAt)))
    const returnableUses = and(
      eq(entitlementUsages.organizationId, organizationId),
      isNull(entitlementUsages.returnedAt),
      inArray(entitlementUsages.bookingId, returnableBookingIds),
    )
    const usesOfEntitlement = db
      .select({ count: sql`count(*)` })
      .from(entitlementUsages)
      .where(and(returnableUses, eq(entitlementUsages.entitlementId, entitlements.id)))
    return [
      db
        .update(occurrences)
        .set({ cancelledAt: nowIso, cancelReason: trimmed, updatedAt: nowIso })
        .where(and(eq(occurrences.id, occurrence.id), isNull(occurrences.cancelledAt))),
      db
        .update(entitlements)
        .set({ usedCount: sql`max(${entitlements.usedCount} - (${usesOfEntitlement}), 0)`, updatedAt: nowIso })
        .where(
          inArray(
            entitlements.id,
            db.select({ id: entitlementUsages.entitlementId }).from(entitlementUsages).where(returnableUses),
          ),
        ),
      db.update(entitlementUsages).set({ returnedAt: nowIso, updatedAt: nowIso }).where(returnableUses),
      db
        .update(bookings)
        .set({ cancelledAt: nowIso, cancelReason, cancelledByUserId: actorUserId, updatedAt: nowIso })
        .where(liveBooking),
    ]
  })
  const cancelled = { kind: 'booking.cancelled', bookingIds: confirmed.map(({ id }) => id) } as const
  yield* reportEvent(organization, cancelled, { actor: byStaff(actorUserId), nowIso })
  return true
}, transact)
