import { and, eq } from 'drizzle-orm'
import { Effect } from 'effect'
import { Directory } from '../../../directory/client.ts'
import { workosEvents } from '../../../directory/schema.ts'
import { applyWorkosEvent } from './workos-sync.ts'

export const STALE_PENDING_MS = 5 * 60 * 1000

export const processWorkosEvent = Effect.fn('Webhooks.processWorkosEvent')(function* (
  event: Pick<typeof workosEvents.$inferSelect, 'id' | 'eventType' | 'payload' | 'occurredAt'>,
  nowIso: string,
) {
  const directory = yield* Directory
  const data = event.payload.data as Record<string, unknown>
  return yield* applyWorkosEvent(event.id, event.eventType, data, event.occurredAt, nowIso).pipe(
    Effect.catch((error) =>
      directory
        .query((db) =>
          db
            .update(workosEvents)
            .set({ status: 'failed', lastError: error.message.slice(0, 2000), processedAt: null, updatedAt: nowIso })
            .where(eq(workosEvents.id, event.id)),
        )
        .pipe(Effect.as('failed' as const)),
    ),
  )
})

// WHY: Two deliveries or two sync runs can read the same event. Only the one that still finds it as it was read may process it.
export const claimWorkosEvent = Effect.fn('Webhooks.claimWorkosEvent')(function* (
  event: Pick<typeof workosEvents.$inferSelect, 'id' | 'status' | 'attempts' | 'updatedAt'>,
  nowIso: string,
) {
  const directory = yield* Directory
  const claimed = yield* directory.query((db) =>
    db
      .update(workosEvents)
      .set({ status: 'pending', attempts: event.attempts + 1, updatedAt: nowIso })
      .where(
        and(
          eq(workosEvents.id, event.id),
          eq(workosEvents.status, event.status),
          eq(workosEvents.attempts, event.attempts),
        ),
      )
      .returning({ id: workosEvents.id }),
  )
  return claimed.length > 0
})
