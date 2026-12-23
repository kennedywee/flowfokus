import { and, eq, isNull } from 'drizzle-orm'
import { Effect } from 'effect'
import { Directory } from '../../directory/client.ts'
import { organizationMemberships, organizations } from '../../directory/schema.ts'

export const markOrganizationDeleted = Effect.fn('WorkosSync.markOrganizationDeleted')(function* (
  organizationId: string,
  deletedAt: string,
  nowIso: string,
) {
  const directory = yield* Directory
  const deleted = { workosDeletedAt: deletedAt, workosUpdatedAt: deletedAt, updatedAt: nowIso }
  yield* directory.batch((db) => [
    db
      .update(organizations)
      .set(deleted)
      .where(and(eq(organizations.id, organizationId), isNull(organizations.workosDeletedAt))),
    db
      .update(organizationMemberships)
      .set(deleted)
      .where(
        and(
          eq(organizationMemberships.organizationId, organizationId),
          isNull(organizationMemberships.workosDeletedAt),
        ),
      ),
  ])
})
