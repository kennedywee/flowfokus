import type { Permission } from '@flowfokus/api'
import { and, eq, isNull } from 'drizzle-orm'
import { Effect } from 'effect'
import { Directory } from '../../directory/client.ts'
import { organizationMemberships } from '../../directory/schema.ts'
import { type ApiError, apiError } from '../../http/errors.ts'
import type { WorkosOrganizationMembership, WorkosRole } from '../../integrations/workos.ts'

interface LiveTeam {
  readonly roles: readonly WorkosRole[]
  readonly remoteMemberships: readonly WorkosOrganizationMembership[]
}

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

const REFUSED_TARGET = 'You cannot change a teammate whose role has permissions you do not hold.'
const MANAGE = 'staff:manage'

// WHY: The stored role can be older than the one in WorkOS, so these checks read the WorkOS memberships only.
export const assertManageableTarget = Effect.fnUntraced(function* (
  { roles, remoteMemberships }: LiveTeam,
  workosMembershipId: string,
  permissions: readonly Permission[],
  nextRole: string | null,
): Effect.fn.Return<void, ApiError> {
  const permissionsOf = (slug: string | null) => roles.find((role) => role.slug === slug)?.permissions
  const target = remoteMemberships.find(({ id }) => id === workosMembershipId)
  if (!target) {
    return yield* apiError(422, 'staff_change_refused', 'WorkOS no longer has this membership. Reload the team.')
  }
  const held = permissionsOf(target.role_slug)
  if (!held || held.some((permission) => !permissions.includes(permission))) {
    return yield* apiError(422, 'staff_change_refused', REFUSED_TARGET)
  }
  if (!held.includes(MANAGE) || permissionsOf(nextRole)?.includes(MANAGE)) return
  const anotherManager = remoteMemberships.some(
    ({ id, status, role_slug }) =>
      id !== target.id && status === 'active' && permissionsOf(role_slug)?.includes(MANAGE),
  )
  if (!anotherManager) {
    return yield* apiError(422, 'staff_change_refused', `At least one active member must keep ${MANAGE}.`)
  }
})
