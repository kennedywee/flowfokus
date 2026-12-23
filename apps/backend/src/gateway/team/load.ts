import type { Permission, Schemas } from '@flowfokus/api'
import { and, eq, isNull } from 'drizzle-orm'
import { DateTime, Effect } from 'effect'
import { Directory } from '../../directory/client.ts'
import { type OrganizationRow, organizationMemberships, users, type UserRow } from '../../directory/schema.ts'
import { formatActorName } from '../../directory/staff.ts'
import { apiError } from '../../http/errors.ts'
import { Workos } from '../../integrations/workos.ts'

export const loadTeamState = Effect.fn('Team.loadTeamState')(function* (
  organization: OrganizationRow,
  actor: UserRow,
  permissions: readonly Permission[],
) {
  const directory = yield* Directory
  const workos = yield* Workos
  const workosOrgId = organization.workosId
  if (!workosOrgId) {
    return yield* apiError(422, 'staff_change_refused', 'This organization is not linked to WorkOS.')
  }

  const [roles, invitations, remoteMemberships, membershipRows] = yield* Effect.all(
    [
      workos.listRoles(workosOrgId),
      workos.listInvitations(workosOrgId),
      workos.listOrganizationMemberships(workosOrgId),
      directory.query((db) =>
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

  const remoteByUser = new Map(remoteMemberships.map((m) => [m.user_id, m]))
  const syncTargets = membershipRows.flatMap(({ membership, user }) => {
    const remote = remoteByUser.get(user.workosId)
    if (!remote || membership.workosId === remote.id) return []
    return [{ localId: membership.id, workosId: remote.id }]
  })
  if (syncTargets.length > 0) {
    const nowIso = DateTime.formatIso(yield* DateTime.now)
    yield* directory.batch((db) =>
      syncTargets.map(({ localId, workosId }) =>
        db
          .update(organizationMemberships)
          .set({ workosId, syncedAt: nowIso, updatedAt: nowIso })
          .where(eq(organizationMemberships.id, localId)),
      ),
    )
  }

  const syncedWorkosIds = new Map(syncTargets.map((t) => [t.localId, t.workosId]))
  const roleMap = new Map(roles.map((r) => [r.slug, r]))
  const canGrant = (rolePermissions: readonly Permission[]) => rolePermissions.every((p) => permissions.includes(p))

  const sortedMembers = membershipRows
    .map(({ membership, user }) => {
      const workosId = syncedWorkosIds.get(membership.id) ?? membership.workosId
      const roleInfo = roleMap.get(membership.role)
      const manageable =
        membership.userId !== actor.id &&
        workosId !== null &&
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
  return { data, roles, workosOrgId, remoteMemberships }
})
