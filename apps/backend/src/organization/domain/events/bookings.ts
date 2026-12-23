import { and, eq, inArray } from 'drizzle-orm'
import { Effect } from 'effect'
import { Database } from '../../db/client.ts'
import { bookings, occurrences } from '../../db/schema.ts'
import { recordEvents, type Save } from './record.ts'

const MAX_IDS_PER_QUERY = 90

export const recordBookingEvents = Effect.fn('Events.recordBookingEvents')(function* (
  organizationId: string,
  type: 'booking.confirmed' | 'booking.cancelled',
  bookingIds: readonly string[],
  save: Save,
) {
  const database = yield* Database
  for (let start = 0; start < bookingIds.length; start += MAX_IDS_PER_QUERY) {
    const ids = bookingIds.slice(start, start + MAX_IDS_PER_QUERY)
    const rows = yield* database.query((db) =>
      db
        .select({
          id: bookings.id,
          memberId: bookings.memberId,
          saleId: bookings.saleId,
          occurrenceId: occurrences.id,
          programId: occurrences.programId,
          startsAt: occurrences.startsAt,
        })
        .from(bookings)
        .innerJoin(occurrences, and(eq(occurrences.organizationId, organizationId), eq(occurrences.id, bookings.occurrenceId)))
        .where(and(eq(bookings.organizationId, organizationId), inArray(bookings.id, ids))),
    )
    const recorded = rows.map(({ id, memberId, saleId, occurrenceId, programId, startsAt }) => ({
      type,
      subjectId: id,
      payload: {
        ...(memberId ? { member_id: memberId } : {}),
        ...(saleId ? { sale_id: saleId } : {}),
        program_id: programId,
        occurrence_id: occurrenceId,
        starts_at: startsAt,
      },
    }))
    yield* recordEvents(organizationId, recorded, save)
  }
})
