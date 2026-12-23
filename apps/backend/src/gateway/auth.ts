import type { Permission } from '@flowfokus/api'
import { and, eq } from 'drizzle-orm'
import { DateTime, Effect } from 'effect'
import type { Context } from 'hono'
import { Directory } from '../directory/client.ts'
import { requireGymSiteOrganization, requireOrganization } from '../directory/organizations.ts'
import { organizationMemberships, users } from '../directory/schema.ts'
import { type ApiError, apiError } from '../http/errors.ts'
import { Workos } from '../integrations/workos.ts'
import type { StaffCaller } from '../organization/caller.ts'
import { organizationSlug, resolveLocalUser, verifyClaims } from './claims.ts'
import { effectMiddleware, type GatewayContext } from './runtime.ts'

const accountUnavailable = () =>
  apiError(503, 'auth_unavailable', 'Your account could not be loaded from WorkOS. Try again in a moment.')

const findUser = Effect.fnUntraced(function* (workosId: string) {
  const directory = yield* Directory
  const [user] = yield* directory.query((db) => db.select().from(users).where(eq(users.workosId, workosId)).limit(1))
  return user
})

const importUser = Effect.fn('Auth.importUser')(function* (workosId: string) {
  const directory = yield* Directory
  const workos = yield* Workos
  const remote = yield* workos.getUser(workosId).pipe(Effect.mapError(accountUnavailable))
  const nowIso = DateTime.formatIso(yield* DateTime.now)
  yield* directory.query((db) =>
    db
      .insert(users)
      .values({
        id: crypto.randomUUID(),
        workosId: remote.id,
        email: remote.email,
        firstName: remote.first_name ?? null,
        lastName: remote.last_name ?? null,
        workosUpdatedAt: remote.updated_at ?? nowIso,
        createdAt: nowIso,
        updatedAt: nowIso,
      })
      .onConflictDoNothing(),
  )
  return yield* findUser(workosId)
})

const observeStaffMembership = Effect.fnUntraced(function* (organizationId: string, userId: string, role: string) {
  const directory = yield* Directory
  const rows = yield* directory.query((db) =>
    db
      .select()
      .from(organizationMemberships)
      .where(and(eq(organizationMemberships.organizationId, organizationId), eq(organizationMemberships.userId, userId))),
  )
  const live = rows.find((row) => row.workosDeletedAt === null)
  const nowIso = DateTime.formatIso(yield* DateTime.now)
  if (live) {
    const syncedFromWorkos = live.workosId !== null || live.syncedAt !== null
    if (syncedFromWorkos || (live.role === role && live.status === 'active')) return
    yield* directory.query((db) =>
      db
        .update(organizationMemberships)
        .set({ role, status: 'active', updatedAt: nowIso })
        .where(eq(organizationMemberships.id, live.id)),
    )
    return
  }
  if (rows.length > 0) return
  yield* directory.query((db) =>
    db
      .insert(organizationMemberships)
      .values({
        id: crypto.randomUUID(),
        organizationId,
        userId,
        role,
        status: 'active',
        createdAt: nowIso,
        updatedAt: nowIso,
      })
      .onConflictDoNothing(),
  )
})

export const authenticatePublic = effectMiddleware((c) =>
  Effect.gen(function* () {
    const organization = yield* requireGymSiteOrganization(yield* organizationSlug(c), { published: true })
    c.set('caller', { area: 'public', organization })
  }),
)

export const authenticateMember = effectMiddleware((c) =>
  Effect.gen(function* () {
    const claims = yield* verifyClaims(c)
    if (claims.demo) {
      return yield* apiError(403, 'forbidden', 'Demo actors are staff only and have no member access.')
    }
    const organization = yield* requireGymSiteOrganization(yield* organizationSlug(c), { published: false })
    const user = (yield* findUser(claims.userWorkosId)) ?? (yield* importUser(claims.userWorkosId))
    if (!user) return yield* accountUnavailable()
    if (user.workosDeletedAt !== null) {
      return yield* apiError(401, 'invalid_token', 'This WorkOS user was deleted.')
    }
    c.set('caller', { area: 'member', organization, user })
  }),
)

export const verifyMemberEmail = effectMiddleware((c) =>
  Effect.gen(function* () {
    const caller = c.get('caller')
    if (caller?.area !== 'member') return yield* apiError(500, 'internal_error', 'Something went wrong.')
    const workos = yield* Workos
    const remote = yield* workos.getUser(caller.user.workosId).pipe(Effect.mapError(accountUnavailable))
    if (!remote.email || remote.email_verified !== true) {
      return yield* apiError(422, 'email_not_verified', 'Verify your email, then sign in again.')
    }
    if (remote.email !== caller.user.email) {
      const directory = yield* Directory
      const updatedAt = DateTime.formatIso(yield* DateTime.now)
      const workosUpdatedAt = remote.updated_at ?? caller.user.workosUpdatedAt
      yield* directory.query((db) =>
        db.update(users).set({ email: remote.email, workosUpdatedAt, updatedAt }).where(eq(users.id, caller.user.id)),
      )
    }
    c.set('caller', { ...caller, verifiedEmail: remote.email })
  }),
)

export const authenticateSession = effectMiddleware((c) =>
  Effect.gen(function* () {
    const claims = yield* verifyClaims(c)
    c.set('session', { claims, user: yield* resolveLocalUser(claims) })
  }),
)

export const authenticateStaff = effectMiddleware((c) =>
  Effect.gen(function* () {
    const claims = yield* verifyClaims(c)
    const organization = yield* requireOrganization(yield* organizationSlug(c))
    if (!organization.workosId || organization.workosId !== claims.organizationWorkosId) {
      return yield* apiError(403, 'organization_mismatch', 'This session has no staff access to this organization.')
    }
    const user = yield* resolveLocalUser(claims)
    if (!claims.demo && claims.role && organization.workosDeletedAt === null) {
      yield* observeStaffMembership(organization.id, user.id, claims.role)
    }
    c.set('caller', { area: 'staff', organization, user, permissions: claims.permissions, demo: claims.demo })
  }),
)

export const requirePermission = (permission: Permission) =>
  effectMiddleware((c) =>
    getStaff(c).pipe(
      Effect.filterOrFail(
        (staff) => staff.permissions.includes(permission),
        () => apiError(403, 'forbidden', `This action needs the ${permission} permission.`),
      ),
      Effect.asVoid,
    ),
  )

export function getStaff(c: Context<GatewayContext>): Effect.Effect<StaffCaller, ApiError> {
  const caller = c.get('caller')
  return caller?.area === 'staff'
    ? Effect.succeed(caller)
    : Effect.fail(apiError(500, 'internal_error', 'Something went wrong.'))
}
