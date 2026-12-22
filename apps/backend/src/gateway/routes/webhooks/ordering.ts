import { and, eq, inArray } from 'drizzle-orm'
import { Effect, Predicate } from 'effect'
import { Directory } from '../../../directory/client.ts'
import { workosEvents } from '../../../directory/schema.ts'

export function nonEmptyString(value: unknown): string | null {
  return Predicate.isString(value) && value.trim() ? value : null
}

export function readVersion(data: Record<string, unknown>, occurredAt: string): string {
  const updatedAt = nonEmptyString(data.updated_at)
  return updatedAt && Number.isFinite(Date.parse(updatedAt)) ? updatedAt : occurredAt
}

// WHY: Two different records with one version have no safe order, so neither replaces the other. The next sync reads the truth.
export function compareRecord<V extends object>(
  current: V & { workosDeletedAt: string | null; workosUpdatedAt: string | null },
  values: Partial<V>,
  version: string,
): 'version_conflict' | 'unchanged' | 'updated' {
  if (current.workosDeletedAt) return 'version_conflict'
  const stored = current.workosUpdatedAt ? Date.parse(current.workosUpdatedAt) : Number.NEGATIVE_INFINITY
  const incoming = Date.parse(version)
  if (incoming < stored) return 'version_conflict'
  if (incoming > stored) return 'updated'
  const same = (Object.keys(values) as (keyof V)[]).every((key) => values[key] === current[key])
  return same ? 'unchanged' : 'version_conflict'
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
