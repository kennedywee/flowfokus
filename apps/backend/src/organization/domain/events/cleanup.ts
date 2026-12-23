import { and, asc, eq, lt } from 'drizzle-orm'
import { DateTime, Effect } from 'effect'
import { Database, transact } from '../../db/client.ts'
import { events } from '../../db/schema.ts'
import { ensureJob } from '../../jobs/queue.ts'

const KEEP_EVENTS_DAYS = 90

// WHY: The extra day lets one run delete a whole day of events, so the object does not wake for each one.
export const scheduleEventCleanup = Effect.fnUntraced(function* (organizationId: string, oldestIso: string, nowIso: string) {
  const runAt = DateTime.formatIso(DateTime.add(DateTime.makeUnsafe(oldestIso), { days: KEEP_EVENTS_DAYS + 1 }))
  yield* ensureJob(organizationId, { kind: 'delete_old_events', subjectId: organizationId, runAt }, nowIso)
})

export const deleteOldEvents = Effect.fn('Events.deleteOldEvents')(function* (organizationId: string, nowIso: string) {
  const before = DateTime.formatIso(DateTime.subtract(DateTime.makeUnsafe(nowIso), { days: KEEP_EVENTS_DAYS }))
  const database = yield* Database
  yield* database.query((db) =>
    db.delete(events).where(and(eq(events.organizationId, organizationId), lt(events.occurredAt, before))),
  )
  const [oldest] = yield* database.query((db) =>
    db
      .select({ occurredAt: events.occurredAt })
      .from(events)
      .where(eq(events.organizationId, organizationId))
      .orderBy(asc(events.occurredAt))
      .limit(1),
  )
  if (oldest) yield* scheduleEventCleanup(organizationId, oldest.occurredAt, nowIso)
}, transact)
