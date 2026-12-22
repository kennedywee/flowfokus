import { and, eq, inArray } from 'drizzle-orm'
import { Effect, Predicate } from 'effect'
import { Directory } from '../../../directory/client.ts'
import { workosEvents } from '../../../directory/schema.ts'

export function nonEmptyString(value: unknown): string | null {
  return Predicate.isString(value) && value.trim() ? value : null
}

export function isStaleVersion(stored: string | null, occurredAt: string): boolean {
  if (!stored) return false
  const storedTime = Date.parse(stored)
  const eventTime = Date.parse(occurredAt)
  return Number.isFinite(storedTime) && Number.isFinite(eventTime) && storedTime > eventTime
}

export const wasDeleted = Effect.fnUntraced(function* (subject: string, subjectId: string) {
  const directory = yield* Directory
  const rows = yield* directory.query((db) =>
    db
      .select({ id: workosEvents.id })
      .from(workosEvents)
      .where(
        and(
          eq(workosEvents.eventType, `${subject}.deleted`),
          eq(workosEvents.subjectId, subjectId),
          inArray(workosEvents.status, ['processed', 'ignored']),
        ),
      )
      .limit(1),
  )
  return rows.length > 0
})
