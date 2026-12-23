import { eq } from 'drizzle-orm'
import { DateTime, Effect, Predicate } from 'effect'
import { Hono } from 'hono'
import { Directory } from '../../directory/client.ts'
import { organizationMemberships } from '../../directory/schema.ts'
import { apiError } from '../../http/errors.ts'
import { readJsonObject } from '../../http/idempotency.ts'
import { Workos } from '../../integrations/workos.ts'
import { getStaff, requirePermission } from '../auth.ts'
import { effectHandler, type GatewayContext } from '../runtime.ts'
import {
  assertGrantableRole,
  assertManageableTarget,
  loadTeamState,
  requireManageableMembership,
} from '../team/index.ts'

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/
const INVITATION_ID_RE = /^invitation_[A-Za-z0-9]{1,100}$/

export const teamRoutes = new Hono<GatewayContext>()

teamRoutes.get(
  '/team',
  requirePermission('staff:manage'),
  effectHandler((c) =>
    Effect.gen(function* () {
      const { organization, user: actor, permissions } = yield* getStaff(c)
      const { data } = yield* loadTeamState(organization, actor, permissions)
      return c.json({ data })
    }),
  ),
)

teamRoutes.post(
  '/team/invitations',
  requirePermission('staff:manage'),
  effectHandler((c) =>
    Effect.gen(function* () {
      const { organization, user: actor, permissions } = yield* getStaff(c)
      const workos = yield* Workos
      const body = yield* readJsonObject(c)
      const email = Predicate.isString(body.email) ? body.email.trim().toLowerCase() : ''
      const roleSlug = Predicate.isString(body.role) ? body.role.trim() : ''
      if (!EMAIL_RE.test(email) || email.length > 320) {
        return yield* apiError(422, 'staff_change_refused', 'Enter a valid email address.')
      }

      const { roles, workosOrgId } = yield* loadTeamState(organization, actor, permissions)
      yield* assertGrantableRole(roles, roleSlug, permissions)

      yield* workos.createInvitation({
        email,
        organizationId: workosOrgId,
        roleSlug,
        inviterUserId: actor.workosId,
      })
      const refreshed = yield* loadTeamState(organization, actor, permissions)
      return c.json({ data: refreshed.data }, 201)
    }),
  ),
)

teamRoutes.post(
  '/team/invitations/:id/revoke',
  requirePermission('staff:manage'),
  effectHandler((c) =>
    Effect.gen(function* () {
      const { organization, user: actor, permissions } = yield* getStaff(c)
      const workos = yield* Workos
      const invitationId = c.req.param('id')
      if (!INVITATION_ID_RE.test(invitationId)) {
        return yield* apiError(404, 'not_found', 'The record was not found.')
      }
      const { data, roles } = yield* loadTeamState(organization, actor, permissions)
      const invitation = data.invitations.find((inv) => inv.id === invitationId)
      if (!invitation) {
        return yield* apiError(404, 'not_found', 'The record was not found.')
      }
      yield* assertGrantableRole(roles, invitation.role ?? '', permissions)
      yield* workos.revokeInvitation(invitationId)
      const refreshed = yield* loadTeamState(organization, actor, permissions)
      return c.json({ data: refreshed.data })
    }),
  ),
)

teamRoutes.patch(
  '/team/members/:id',
  requirePermission('staff:manage'),
  effectHandler((c) =>
    Effect.gen(function* () {
      const { organization, user: actor, permissions } = yield* getStaff(c)
      const directory = yield* Directory
      const workos = yield* Workos
      const body = yield* readJsonObject(c)
      const roleSlug = Predicate.isString(body.role) ? body.role.trim() : ''

      const { membership, workosMembershipId } = yield* requireManageableMembership(
        organization.id,
        c.req.param('id'),
        actor.id,
      )
      const team = yield* loadTeamState(organization, actor, permissions)
      yield* assertGrantableRole(team.roles, roleSlug, permissions)
      yield* assertManageableTarget(team, workosMembershipId, permissions, roleSlug)

      yield* workos.updateMembershipRole(workosMembershipId, roleSlug)
      const nowIso = DateTime.formatIso(yield* DateTime.now)
      yield* directory.query((db) =>
        db
          .update(organizationMemberships)
          .set({ role: roleSlug, updatedAt: nowIso })
          .where(eq(organizationMemberships.id, membership.id)),
      )

      const refreshed = yield* loadTeamState(organization, actor, permissions)
      return c.json({ data: refreshed.data })
    }),
  ),
)

teamRoutes.delete(
  '/team/members/:id',
  requirePermission('staff:manage'),
  effectHandler((c) =>
    Effect.gen(function* () {
      const { organization, user: actor, permissions } = yield* getStaff(c)
      const directory = yield* Directory
      const workos = yield* Workos

      const { membership, workosMembershipId } = yield* requireManageableMembership(
        organization.id,
        c.req.param('id'),
        actor.id,
      )
      const team = yield* loadTeamState(organization, actor, permissions)
      yield* assertManageableTarget(team, workosMembershipId, permissions, null)
      yield* workos.deleteMembership(workosMembershipId)
      const nowIso = DateTime.formatIso(yield* DateTime.now)
      yield* directory.query((db) =>
        db
          .update(organizationMemberships)
          .set({ workosDeletedAt: nowIso, updatedAt: nowIso })
          .where(eq(organizationMemberships.id, membership.id)),
      )

      const refreshed = yield* loadTeamState(organization, actor, permissions)
      return c.json({ data: refreshed.data })
    }),
  ),
)
