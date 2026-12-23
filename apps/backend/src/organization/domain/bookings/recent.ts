import { and, asc, desc, eq, getTableColumns, gt, isNotNull, isNull, lte, or } from 'drizzle-orm'
import { Effect } from 'effect'
import { Database } from '../../db/client.ts'
import { bookings, occurrences } from '../../db/schema.ts'

const EARLIER_BOOKINGS = 10

export const loadRecentBookings = Effect.fn('Bookings.loadRecentBookings')(function* (
  organizationId: string,
  memberId: string,
  nowIso: string,
) {
  const database = yield* Database
  const confirmed = and(
    eq(bookings.organizationId, organizationId),
    isNotNull(bookings.confirmedAt),
    or(eq(bookings.memberId, memberId), eq(bookings.holderMemberId, memberId)),
  )
  const sameOccurrence = and(eq(occurrences.id, bookings.occurrenceId), eq(occurrences.organizationId, organizationId))
  const [coming, earlier] = yield* Effect.all([
    database.query((db) =>
      db
        .select(getTableColumns(bookings))
        .from(bookings)
        .innerJoin(occurrences, sameOccurrence)
        .where(and(confirmed, isNull(bookings.cancelledAt), gt(occurrences.endsAt, nowIso)))
        .orderBy(asc(occurrences.startsAt), asc(bookings.id)),
    ),
    database.query((db) =>
      db
        .select(getTableColumns(bookings))
        .from(bookings)
        .innerJoin(occurrences, sameOccurrence)
        .where(and(confirmed, or(isNotNull(bookings.cancelledAt), lte(occurrences.endsAt, nowIso))))
        .orderBy(desc(occurrences.startsAt), asc(bookings.id))
        .limit(EARLIER_BOOKINGS),
    ),
  ])
  return [...coming, ...earlier]
})
