import { and, eq } from 'drizzle-orm'
import { Effect, Predicate } from 'effect'
import { loadActiveStaff } from '../../../directory/staff.ts'
import { apiError } from '../../../http/errors.ts'
import type { BatchWrites } from '../../db/client.ts'
import { programHosts } from '../../db/schema.ts'

const MAX_HOSTS = 20

export const requireProgramHosts = Effect.fn('Programs.requireProgramHosts')(function* (
  organizationId: string,
  rawHostIds: unknown,
) {
  if (!Array.isArray(rawHostIds)) return null
  const ids = [...new Set(rawHostIds.filter((id): id is string => Predicate.isString(id) && id.trim() !== ''))]
  if (ids.length > MAX_HOSTS) {
    return yield* apiError(422, 'validation_failed', 'Program is invalid.', {
      host_ids: [`can have at most ${MAX_HOSTS} hosts`],
    })
  }
  if (ids.length === 0) return ids

  const active = new Set((yield* loadActiveStaff(organizationId)).map((staff) => staff.id))
  if (ids.some((id) => !active.has(id))) {
    return yield* apiError(422, 'validation_failed', 'Program is invalid.', { host_ids: ['were not found'] })
  }
  return ids
})

export function programHostStatements(
  organizationId: string,
  programId: string,
  hostIds: readonly string[] | null,
  nowIso: string,
): BatchWrites {
  if (!hostIds) return () => []
  return (db) => [
    db
      .delete(programHosts)
      .where(and(eq(programHosts.organizationId, organizationId), eq(programHosts.programId, programId))),
    ...hostIds.map((organizationMembershipId, position) =>
      db.insert(programHosts).values({
        id: crypto.randomUUID(),
        organizationId,
        programId,
        organizationMembershipId,
        position,
        createdAt: nowIso,
        updatedAt: nowIso,
      }),
    ),
  ]
}
