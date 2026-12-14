import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm'
import { Effect } from 'effect'
import { type AppBatchItem, type AppDb, Database } from '../../db/client.ts'
import { type BookingRow, bookings, entitlements, entitlementUsages, type OccurrenceRow, occurrences } from '../../db/schema.ts'
import { apiError } from '../../http/errors.ts'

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
            .update(entitlementUsages)
            .set({ returnedAt: options.nowIso, updatedAt: options.nowIso })
            .where(eq(entitlementUsages.id, usage.id)),
          db
            .update(entitlements)
            .set({ usedCount: sql`max(${entitlements.usedCount} - 1, 0)`, updatedAt: options.nowIso })
            .where(eq(entitlements.id, usage.entitlementId)),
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
  organizationId: string,
  occurrence: OccurrenceRow,
  actorUserId: string,
  reason: string,
  nowIso: string,
) {
  if (occurrence.cancelledAt !== null) return false
  const trimmed = reason.trim()
  if (!trimmed) {
    return yield* apiError(422, 'validation_failed', 'Occurrence is invalid.', { cancel_reason: ["can't be blank"] })
  }
  const database = yield* Database
  const liveBookings = yield* database.query((db) =>
    db
      .select()
      .from(bookings)
      .where(
        and(
          eq(bookings.organizationId, organizationId),
          eq(bookings.occurrenceId, occurrence.id),
          isNull(bookings.cancelledAt),
        ),
      )
      .orderBy(asc(bookings.id)),
  )
  const usages = yield* loadReturnableUsages(organizationId, liveBookings)
  const cancelReason = `The time was cancelled: ${trimmed}`

  yield* database.batch((db) => [
    db
      .update(occurrences)
      .set({ cancelledAt: nowIso, cancelReason: trimmed, updatedAt: nowIso })
      .where(eq(occurrences.id, occurrence.id)),
    ...liveBookings.flatMap((booking) =>
      buildCancelStatements(db, booking, usages.get(booking.id), { actorUserId, reason: cancelReason, nowIso }),
    ),
  ])
  return true
})
