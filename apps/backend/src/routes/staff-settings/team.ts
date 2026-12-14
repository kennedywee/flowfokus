import { eq } from 'drizzle-orm'
import { DateTime, Effect, Predicate } from 'effect'
import { Hono } from 'hono'
import { Database } from '../../db/client.ts'
import { organizationMemberships } from '../../db/schema.ts'
import {
  assertGrantableRole,
  assertManageableTarget,
  loadTeamState,
  requireManageableMembership,
} from '../../domain/team/index.ts'
import type { AppContext } from '../../env.ts'
import { getActor, getStaffOrganization, requirePermission, requireStaff } from '../../http/auth.ts'
import { apiError } from '../../http/errors.ts'
import { readJsonObject } from '../../http/idempotency.ts'
import { effectHandler } from '../../http/runtime.ts'
import { Workos } from '../../integrations/workos.ts'

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/
const INVITATION_ID_RE = /^invitation_[A-Za-z0-9]{1,100}$/

export const staffTeamRoutes = new Hono<AppContext>()

staffTeamRoutes.get(
  '/team',
  requireStaff,
  requirePermission('staff:manage'),
  effectHandler((c) =>
    Effect.gen(function* () {
      const organization = yield* getStaffOrganization(c)
      const actor = yield* getActor(c)
      const { data } = yield* loadTeamState(organization, actor, c.get('permissions') ?? [])
      return c.json({ data })
    }),
  ),
)

staffTeamRoutes.post(
  '/team/invitations',
  requireStaff,
  requirePermission('staff:manage'),
  effectHandler((c) =>
    Effect.gen(function* () {
      const workos = yield* Workos
      const organization = yield* getStaffOrganization(c)
      const actor = yield* getActor(c)
      const permissions = c.get('permissions') ?? []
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

staffTeamRoutes.post(
  '/team/invitations/:id/revoke',
  requireStaff,
  requirePermission('staff:manage'),
  effectHandler((c) =>
    Effect.gen(function* () {
      const workos = yield* Workos
      const organization = yield* getStaffOrganization(c)
      const actor = yield* getActor(c)
      const permissions = c.get('permissions') ?? []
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

staffTeamRoutes.patch(
  '/team/members/:id',
  requireStaff,
  requirePermission('staff:manage'),
  effectHandler((c) =>
    Effect.gen(function* () {
      const database = yield* Database
      const workos = yield* Workos
      const organization = yield* getStaffOrganization(c)
      const actor = yield* getActor(c)
      const permissions = c.get('permissions') ?? []
      const body = yield* readJsonObject(c)
      const roleSlug = Predicate.isString(body.role) ? body.role.trim() : ''

      const { membership, workosMembershipId } = yield* requireManageableMembership(
        organization.id,
        c.req.param('id'),
        actor.id,
      )
      const { roles } = yield* loadTeamState(organization, actor, permissions)
      yield* assertManageableTarget(roles, membership.role, permissions)
      yield* assertGrantableRole(roles, roleSlug, permissions)

      yield* workos.updateMembershipRole(workosMembershipId, roleSlug)
      const nowIso = DateTime.formatIso(yield* DateTime.now)
      yield* database.query((db) =>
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

staffTeamRoutes.delete(
  '/team/members/:id',
  requireStaff,
  requirePermission('staff:manage'),
  effectHandler((c) =>
    Effect.gen(function* () {
      const database = yield* Database
      const workos = yield* Workos
      const organization = yield* getStaffOrganization(c)
      const actor = yield* getActor(c)
      const permissions = c.get('permissions') ?? []

      const { membership, workosMembershipId } = yield* requireManageableMembership(
        organization.id,
        c.req.param('id'),
        actor.id,
      )
      const { roles } = yield* loadTeamState(organization, actor, permissions)
      yield* assertManageableTarget(roles, membership.role, permissions)
      yield* workos.deleteMembership(workosMembershipId)
      const nowIso = DateTime.formatIso(yield* DateTime.now)
      yield* database.query((db) =>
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
