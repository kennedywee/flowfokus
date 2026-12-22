import type { Permission } from '@flowfokus/api'
import { and, eq, isNull } from 'drizzle-orm'
import { Effect } from 'effect'
import { Directory } from '../../directory/client.ts'
import { organizationMemberships } from '../../directory/schema.ts'
import { type ApiError, apiError } from '../../http/errors.ts'
import type { WorkosRole } from '../../integrations/workos.ts'

export const assertGrantableRole = Effect.fnUntraced(function* (
  roles: readonly WorkosRole[],
  roleSlug: string,
  permissions: readonly Permission[],
): Effect.fn.Return<WorkosRole, ApiError> {
  const targetRole = roles.find((r) => r.slug === roleSlug)
  if (!targetRole) {
    return yield* apiError(422, 'staff_change_refused', `The role "${roleSlug}" does not exist.`)
  }
  const missing = targetRole.permissions.filter((p) => !permissions.includes(p))
  if (missing.length > 0) {
    return yield* apiError(
      422,
      'staff_change_refused',
      `You cannot grant ${roleSlug}: it includes ${missing.join(', ')}, which you do not hold.`,
    )
  }
  return targetRole
})

export const requireManageableMembership = Effect.fn('Team.requireManageableMembership')(function* (
  organizationId: string,
  membershipId: string,
  actorId: string,
) {
  const directory = yield* Directory
  const rows = yield* directory.query((db) =>
    db
      .select()
      .from(organizationMemberships)
      .where(
        and(
          eq(organizationMemberships.organizationId, organizationId),
          eq(organizationMemberships.id, membershipId),
          isNull(organizationMemberships.workosDeletedAt),
        ),
      )
      .limit(1),
  )
  const membership = rows[0]
  if (!membership) return yield* apiError(404, 'not_found', 'The record was not found.')
  if (membership.userId === actorId) {
    return yield* apiError(422, 'staff_change_refused', 'You cannot change your own access. Ask another manager.')
  }
  if (!membership.workosId) {
    return yield* apiError(
      422,
      'staff_change_refused',
      'This membership has not synced from WorkOS yet. Try again in a moment.',
    )
  }
  return { membership, workosMembershipId: membership.workosId }
})

export const assertManageableTarget = Effect.fnUntraced(function* (
  roles: readonly WorkosRole[],
  targetRoleSlug: string,
  permissions: readonly Permission[],
): Effect.fn.Return<void, ApiError> {
  const targetRole = roles.find((r) => r.slug === targetRoleSlug)
  if (!targetRole || targetRole.permissions.some((p) => !permissions.includes(p))) {
    return yield* apiError(
      422,
      'staff_change_refused',
      'You cannot change a teammate whose role has permissions you do not hold.',
    )
  }
})

