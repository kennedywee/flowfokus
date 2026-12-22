import { eq } from 'drizzle-orm'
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
