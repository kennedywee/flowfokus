import type { Permission } from '@flowfokus/api'
import { and, eq } from 'drizzle-orm'
import { DateTime, Effect } from 'effect'
import type { Context, MiddlewareHandler } from 'hono'
import { Database } from '../db/client.ts'
import { members, organizationMemberships, users } from '../db/schema.ts'
import type { AppContext, MemberRow, OrganizationRow, UserRow } from '../env.ts'
import { Workos } from '../integrations/workos.ts'
import {
  resolveGymSiteOrganizationByHeader,
  resolveLocalUser,
  resolveOrganizationByHeader,
  verifyClaims,
} from './auth/claims.ts'
import { type ApiError, apiError } from './errors.ts'
import { effectMiddleware } from './runtime.ts'

const authenticateMemberUser = Effect.fn('Auth.authenticateMemberUser')(function* (c: Context<AppContext>) {
  const claims = yield* verifyClaims(c)
  if (claims.demo) {
    return yield* apiError(403, 'forbidden', 'Demo actors are staff only and have no member access.')
  }
  const organization = yield* resolveGymSiteOrganizationByHeader(c)
  const database = yield* Database

  let existing = yield* database.query((db) =>
    db.select().from(users).where(eq(users.workosId, claims.userWorkosId)).limit(1),
  )

  if (!existing[0]) {
    const workos = yield* Workos
    const remote = yield* workos
      .getUser(claims.userWorkosId)
      .pipe(
        Effect.mapError(() =>
          apiError(503, 'auth_unavailable', 'Your account could not be loaded from WorkOS. Try again in a moment.'),
        ),
      )
    const nowIso = DateTime.formatIso(yield* DateTime.now)
    yield* database.query((db) =>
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
    existing = yield* database.query((db) =>
      db.select().from(users).where(eq(users.workosId, claims.userWorkosId)).limit(1),
    )
  }

  const user = existing[0]
  if (!user) {
    return yield* apiError(
      503,
      'auth_unavailable',
      'Your account could not be loaded from WorkOS. Try again in a moment.',
    )
  }
  if (user.workosDeletedAt !== null) {
    return yield* apiError(401, 'invalid_token', 'This WorkOS user was deleted.')
  }

  c.set('claims', claims)
  c.set('organization', organization)
  c.set('user', user)
  c.set('permissions', [])
  c.set('demo', false)

  return { organization, user }
})

const observeStaffMembership = Effect.fnUntraced(function* (organizationId: string, userId: string, role: string) {
  const database = yield* Database
  const rows = yield* database.query((db) =>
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
    yield* database.query((db) =>
      db
        .update(organizationMemberships)
        .set({ role, status: 'active', updatedAt: nowIso })
        .where(eq(organizationMemberships.id, live.id)),
    )
    return
  }
  if (rows.length > 0) return
  yield* database.query((db) =>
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

export const requireStaffUser = effectMiddleware((c) =>
  Effect.gen(function* () {
    const claims = yield* verifyClaims(c)
    const user = yield* resolveLocalUser(claims)
    c.set('claims', claims)
    c.set('user', user)
    c.set('permissions', claims.permissions)
    c.set('demo', claims.demo)
  }),
)

export const requireStaff = effectMiddleware((c) =>
  Effect.gen(function* () {
    if (c.get('staffVerified')) return
    const claims = yield* verifyClaims(c)
    const organization = yield* resolveOrganizationByHeader(c)
    if (!organization.workosId || organization.workosId !== claims.organizationWorkosId) {
      return yield* apiError(403, 'organization_mismatch', 'This session has no staff access to this organization.')
    }
    const user = yield* resolveLocalUser(claims)
    if (!claims.demo && claims.role) {
      yield* observeStaffMembership(organization.id, user.id, claims.role)
    }

    c.set('claims', claims)
    c.set('organization', organization)
    c.set('user', user)
    c.set('permissions', claims.permissions)
    c.set('demo', claims.demo)
    c.set('staffVerified', true)
  }),
)

export function requirePermission(permission: Permission): MiddlewareHandler<AppContext> {
  return effectMiddleware((c) =>
    Effect.gen(function* () {
      const perms = c.get('permissions') ?? []
      if (!perms.includes(permission)) {
        return yield* apiError(403, 'forbidden', `This action needs the ${permission} permission.`)
      }
    }),
  )
}

export const requireMemberUser = effectMiddleware((c) => authenticateMemberUser(c).pipe(Effect.asVoid))

export const requireMember = effectMiddleware((c) =>
  Effect.gen(function* () {
    const { organization, user } = yield* authenticateMemberUser(c)
    const database = yield* Database
    const rows = yield* database.query((db) =>
      db
        .select()
        .from(members)
        .where(and(eq(members.organizationId, organization.id), eq(members.userId, user.id)))
        .limit(1),
    )
    const member = rows[0]
    if (!member) {
      return yield* apiError(
        403,
        'member_not_linked',
        `Your sign-in is not linked to a member of ${organization.name} yet. Enter the code from the front desk.`,
      )
    }
    c.set('member', member)
  }),
)

export const getStaffOrganization = Effect.fnUntraced(function* (
  c: Context<AppContext>,
): Effect.fn.Return<OrganizationRow, ApiError> {
  const org = c.get('organization')
  if (!org) return yield* apiError(500, 'internal_error', 'Something went wrong.')
  return org
})

export const getActor = Effect.fnUntraced(function* (
  c: Context<AppContext>,
): Effect.fn.Return<UserRow, ApiError> {
  const user = c.get('user')
  if (!user) return yield* apiError(500, 'internal_error', 'Something went wrong.')
  return user
})

export const getMember = Effect.fnUntraced(function* (
  c: Context<AppContext>,
): Effect.fn.Return<MemberRow, ApiError> {
  const member = c.get('member')
  if (!member) return yield* apiError(500, 'internal_error', 'Something went wrong.')
  return member
})

export function formatActorName(user: Pick<UserRow, 'firstName' | 'lastName' | 'email'>): string {
  const parts = [user.firstName, user.lastName].filter((part): part is string => Boolean(part && part.trim()))
  return parts.length > 0 ? parts.join(' ') : user.email
}
