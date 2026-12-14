import type { Permission, Schemas } from '@flowfokus/api'
import { and, eq, isNull } from 'drizzle-orm'
import { Effect } from 'effect'
import { Database } from '../../db/client.ts'
import { organizationMemberships, users } from '../../db/schema.ts'
import type { OrganizationRow, UserRow } from '../../env.ts'
import { formatActorName } from '../../http/auth.ts'
import { apiError } from '../../http/errors.ts'
import { Workos } from '../../integrations/workos.ts'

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
        status: membership.status,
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
