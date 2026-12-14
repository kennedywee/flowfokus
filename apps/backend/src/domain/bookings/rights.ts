import { and, asc, eq, gt, isNull } from 'drizzle-orm'
import { Effect } from 'effect'
import { Database } from '../../db/client.ts'
import { type EntitlementRow, entitlements, type OccurrenceRow, type ProgramRow } from '../../db/schema.ts'
import { benefitScopeCoversProgram } from '../queries.ts'
import { serializeEntitlement } from '../serializers/index.ts'

export function entitlementCoversOccurrence(
  entitlement: EntitlementRow,
  occurrence: OccurrenceRow,
  program: ProgramRow,
): boolean {
  if (entitlement.revokedAt !== null) return false
  if (!(entitlement.startsAt <= occurrence.startsAt && occurrence.startsAt < entitlement.endsAt)) return false
  if (entitlement.occurrenceId !== null && entitlement.occurrenceId !== occurrence.id) return false
  return benefitScopeCoversProgram(entitlement, program)
}

export function entitlementIsUsable(entitlement: EntitlementRow): boolean {
  return entitlement.usageLimit === null || entitlement.usedCount < entitlement.usageLimit
}

export const getMemberRightsForOccurrence = Effect.fn('Bookings.getMemberRightsForOccurrence')(function* (
  organizationId: string,
  memberId: string,
  occurrence: OccurrenceRow,
  program: ProgramRow,
  nowIso: string,
) {
  const database = yield* Database
  const rows = yield* database.query((db) =>
    db
      .select()
      .from(entitlements)
      .where(
        and(
          eq(entitlements.organizationId, organizationId),
          eq(entitlements.memberId, memberId),
          eq(entitlements.kind, 'program_access'),
          isNull(entitlements.revokedAt),
          gt(entitlements.endsAt, occurrence.startsAt),
        ),
      )
      .orderBy(asc(entitlements.endsAt), asc(entitlements.id)),
  )

  return rows
    .filter((row) => entitlementCoversOccurrence(row, occurrence, program) && entitlementIsUsable(row))
    .map((row) => serializeEntitlement(row, nowIso))
})
