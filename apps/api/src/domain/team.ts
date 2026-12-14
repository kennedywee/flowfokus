import type { Permission, Schemas } from '@flowfokus/api'
import { and, eq, isNull } from 'drizzle-orm'
import { Effect } from 'effect'
import { Database } from '../db/client.ts'
import { organizationMemberships, users } from '../db/schema.ts'
import type { OrganizationRow, UserRow } from '../env.ts'
import { formatActorName } from '../http/auth.ts'
import { type ApiError, apiError } from '../http/errors.ts'
import { Workos, type WorkosRole } from '../integrations/workos.ts'

export const loadTeamState = Effect.fn('Team.loadTeamState')(function* (
  organization: OrganizationRow,
  actor: UserRow,
  permissions: readonly Permission[],
) {
  const database = yield* Database
  const workos = yield* Workos
  const workosOrgId = organization.workosId
  if (!workosOrgId) {
    return yield* apiError(422, 'staff_change_refused', 'This organization is not linked to WorkOS.')
  }

  const [roles, invitations, membershipRows] = yield* Effect.all(
    [
      workos.listRoles(workosOrgId),
      workos.listInvitations(workosOrgId),
      database.query((db) =>
        db
          .select({ membership: organizationMemberships, user: users })
          .from(organizationMemberships)
          .innerJoin(users, eq(users.id, organizationMemberships.userId))
          .where(
            and(
              eq(organizationMemberships.organizationId, organization.id),
              isNull(organizationMemberships.workosDeletedAt),
            ),
          ),
      ),
    ],
    { concurrency: 'unbounded' },
  )

  const roleMap = new Map(roles.map((r) => [r.slug, r]))
  const canGrant = (rolePermissions: readonly Permission[]) => rolePermissions.every((p) => permissions.includes(p))

  const sortedMembers = membershipRows
    .map(({ membership, user }) => {
      const roleInfo = roleMap.get(membership.role)
      const manageable =
        membership.userId !== actor.id &&
        membership.workosId !== null &&
        roleInfo !== undefined &&
        roleInfo.permissions.length > 0 &&
        canGrant(roleInfo.permissions)
      return {
        id: membership.id,
        name: formatActorName(user),
        email: user.email,
        role: membership.role,
        role_name: roleInfo?.name ?? membership.role,
        status: (membership.status === 'inactive' || membership.status === 'pending'
          ? membership.status
          : 'active') as Schemas['TeamMember']['status'],
        you: membership.userId === actor.id,
        manageable,
      }
    })
    .sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()) || a.id.localeCompare(b.id))

  const pendingInvitations = invitations
    .filter((inv) => inv.state === 'pending')
    .map((inv) => ({
      id: inv.id,
      email: inv.email,
      role: inv.role_slug,
      state: inv.state,
      expires_at: inv.expires_at,
      accept_url: inv.accept_invitation_url,
    }))

  const data: Schemas['Team'] = {
    members: sortedMembers,
    invitations: pendingInvitations,
    roles: roles.map((role) => ({
      slug: role.slug,
      name: role.name,
      permissions: role.permissions,
      grantable: canGrant(role.permissions),
    })),
  }
  return { data, roles, workosOrgId }
})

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
  const database = yield* Database
  const rows = yield* database.query((db) =>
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
