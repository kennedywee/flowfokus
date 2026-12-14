import type { Permission } from '@flowfokus/api'
import { and, eq, isNull } from 'drizzle-orm'
import { DateTime, Effect } from 'effect'
import type { Context, MiddlewareHandler } from 'hono'
import { Database } from '../db/client.ts'
import { features, members, organizationMemberships, organizations, users } from '../db/schema.ts'
import { gymSiteFeatureEnabledJoin } from '../domain/queries.ts'
import {
  ApiEnv,
  type AppContext,
  type EnvBindings,
  type IdentityClaims,
  isLocalEnv,
  type MemberRow,
  type OrganizationRow,
  type UserRow,
} from '../env.ts'
import { constantTimeEqual, Workos } from '../integrations/workos.ts'
import { type ApiError, apiError } from './errors.ts'
import { ORGANIZATION_HEADER } from './organization.ts'
import { effectMiddleware } from './runtime.ts'

const DEMO_PERMISSIONS: Permission[] = [
  'members:read',
  'members:create',
  'members:link',
  'products:read',
  'products:create',
  'products:update',
  'purchases:read',
  'purchases:create',
  'purchases:fulfill',
  'purchases:fulfill_unpaid',
  'payments:create',
  'purchases:refund',
  'purchases:void',
  'memberships:revoke',
  'programs:read',
  'programs:manage',
  'bookings:create',
  'bookings:manage',
  'settings:manage',
  'staff:manage',
]

const DEMO_USER_WORKOS_ID = 'user_kennedy'
const DEMO_ORG_WORKOS_ID = 'org_chainsaw'
const MIN_DEMO_TOKEN_LENGTH = 16

function demoRequested(env: EnvBindings): boolean {
  return env.FLOWFOKUS_DEMO_MODE?.trim().toLowerCase() === 'true'
}

const demoClaimsFor = Effect.fnUntraced(function* (
  bearer: string,
  env: EnvBindings,
): Effect.fn.Return<IdentityClaims | null, ApiError> {
  if (!demoRequested(env)) return null
  if (!isLocalEnv(env)) {
    return yield* apiError(
      503,
      'auth_not_configured',
      'FLOWFOKUS_DEMO_MODE=true is not allowed in production. Demo authentication is local-only.',
    )
  }
  const token = env.FLOWFOKUS_DEMO_TOKEN ?? ''
  if (token.length < MIN_DEMO_TOKEN_LENGTH) {
    return yield* apiError(
      503,
      'auth_not_configured',
      `FLOWFOKUS_DEMO_TOKEN must be at least ${MIN_DEMO_TOKEN_LENGTH} characters when FLOWFOKUS_DEMO_MODE=true.`,
    )
  }
  if (!constantTimeEqual(bearer, token)) return null
  return {
    userWorkosId: DEMO_USER_WORKOS_ID,
    organizationWorkosId: DEMO_ORG_WORKOS_ID,
    permissions: DEMO_PERMISSIONS,
    role: 'owner',
    demo: true,
  }
})

function extractBearerToken(c: Context<AppContext>): string | null {
  const auth = c.req.header('Authorization') ?? ''
  const spaceIdx = auth.indexOf(' ')
  if (spaceIdx === -1) return null
  const scheme = auth.slice(0, spaceIdx)
  const token = auth.slice(spaceIdx + 1).trim()
  if (scheme.toLowerCase() !== 'bearer' || !token) return null
  return token
}

const verifyClaims = Effect.fn('Auth.verifyClaims')(function* (c: Context<AppContext>) {
  const token = extractBearerToken(c)
  if (!token) {
    return yield* apiError(401, 'unauthenticated', 'Send Authorization: Bearer <token>.')
  }

  const env = yield* ApiEnv
  const demo = yield* demoClaimsFor(token, env)
  if (demo) return demo

  if (env.WORKOS_CLIENT_ID?.trim()) {
    const workos = yield* Workos
    return yield* workos.verifyJwt(token)
  }

  if (demoRequested(env)) {
    return yield* apiError(401, 'invalid_token', 'The Bearer token is not valid.')
  }

  return yield* apiError(
    503,
    'auth_not_configured',
    'Authentication is not configured. Set up WorkOS, or set FLOWFOKUS_DEMO_MODE=true in local development.',
  )
})

const resolveLocalUser = Effect.fn('Auth.resolveLocalUser')(function* (claims: IdentityClaims) {
  const database = yield* Database
  const rows = yield* database.query((db) =>
    db.select().from(users).where(eq(users.workosId, claims.userWorkosId)).limit(1),
  )
  const user = rows[0]
  if (!user) {
    return yield* apiError(
      503,
      'auth_unavailable',
      claims.demo ? 'The demo user is missing. Run local D1 seed.' : 'This WorkOS user has no local record yet.',
    )
  }
  if (user.workosDeletedAt !== null) {
    return yield* apiError(401, 'invalid_token', 'This WorkOS user was deleted.')
  }
  return user
})

const resolveOrganizationByHeader = Effect.fn('Auth.resolveOrganizationByHeader')(function* (c: Context<AppContext>) {
  const slug = c.req.header(ORGANIZATION_HEADER)?.trim().toLowerCase() ?? ''
  if (!slug) {
    return yield* apiError(
      400,
      'organization_required',
      `Send the ${ORGANIZATION_HEADER} header with the gym slug.`,
    )
  }
  const database = yield* Database
  const rows = yield* database.query((db) =>
    db.select().from(organizations).where(eq(organizations.slug, slug)).limit(1),
  )
  const org = rows[0]
  if (!org) {
    return yield* apiError(404, 'not_found', 'The organization was not found.')
  }
  return org
})

const resolveGymSiteOrganizationByHeader = Effect.fn('Auth.resolveGymSiteOrganizationByHeader')(function* (
  c: Context<AppContext>,
) {
  const slug = c.req.header(ORGANIZATION_HEADER)?.trim().toLowerCase() ?? ''
  if (!slug) {
    return yield* apiError(
      400,
      'organization_required',
      `Send the ${ORGANIZATION_HEADER} header with the gym slug.`,
    )
  }
  const database = yield* Database
  const rows = yield* database.query((db) =>
    db
      .select({ organization: organizations })
      .from(organizations)
      .innerJoin(features, gymSiteFeatureEnabledJoin())
      .where(eq(organizations.slug, slug))
      .limit(1),
  )
  const org = rows[0]?.organization
  if (!org) {
    return yield* apiError(404, 'not_found', 'The organization was not found.')
  }
  return org
})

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
    const claims = yield* verifyClaims(c)
    const organization = yield* resolveOrganizationByHeader(c)
    if (!organization.workosId || organization.workosId !== claims.organizationWorkosId) {
      return yield* apiError(403, 'organization_mismatch', 'This session has no staff access to this organization.')
    }
    const user = yield* resolveLocalUser(claims)
    if (!claims.demo && claims.role) {
      const database = yield* Database
      const existing = yield* database.query((db) =>
        db
          .select()
          .from(organizationMemberships)
          .where(
            and(
              eq(organizationMemberships.organizationId, organization.id),
              eq(organizationMemberships.userId, user.id),
              isNull(organizationMemberships.workosDeletedAt),
            ),
          )
          .limit(1),
      )
      const nowIso = DateTime.formatIso(yield* DateTime.now)
      const role = claims.role
      if (existing[0]) {
        const current = existing[0]
        if (current.role !== role || current.status !== 'active') {
          yield* database.query((db) =>
            db
              .update(organizationMemberships)
              .set({ role, status: 'active', updatedAt: nowIso })
              .where(eq(organizationMemberships.id, current.id)),
          )
        }
      } else {
        yield* database.query((db) =>
          db.insert(organizationMemberships).values({
            id: crypto.randomUUID(),
            organizationId: organization.id,
            userId: user.id,
            role,
            status: 'active',
            createdAt: nowIso,
            updatedAt: nowIso,
          }),
        )
      }
    }

    c.set('claims', claims)
    c.set('organization', organization)
    c.set('user', user)
    c.set('permissions', claims.permissions)
    c.set('demo', claims.demo)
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
