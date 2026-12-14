import type { Permission } from '@flowfokus/api'
import { and, eq, isNull, or } from 'drizzle-orm'
import type { Context, MiddlewareHandler } from 'hono'
import { features, members, organizationMemberships, organizations, users } from '../db/schema.ts'
import type { AppContext, EnvBindings, IdentityClaims, MemberRow, OrganizationRow, UserRow } from '../env.ts'
import { isLocalEnv } from '../env.ts'
import { constantTimeEqual, verifyWorkosJwt, WorkosApiClient } from '../integrations/workos.ts'
import { ApiError } from './errors.ts'
import { ORGANIZATION_HEADER } from './organization.ts'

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

function demoClaimsFor(bearer: string, env: EnvBindings): IdentityClaims | null {
  if (!demoRequested(env)) return null
  if (!isLocalEnv(env)) {
    throw new ApiError(503, 'auth_not_configured', 'FLOWFOKUS_DEMO_MODE=true is not allowed in production. Demo authentication is local-only.')
  }
  const token = env.FLOWFOKUS_DEMO_TOKEN ?? ''
  if (token.length < MIN_DEMO_TOKEN_LENGTH) {
    throw new ApiError(503, 'auth_not_configured', `FLOWFOKUS_DEMO_TOKEN must be at least ${MIN_DEMO_TOKEN_LENGTH} characters when FLOWFOKUS_DEMO_MODE=true.`)
  }
  if (!constantTimeEqual(bearer, token)) return null
  return {
    userWorkosId: DEMO_USER_WORKOS_ID,
    organizationWorkosId: DEMO_ORG_WORKOS_ID,
    permissions: DEMO_PERMISSIONS,
    role: 'owner',
    demo: true,
  }
}

function extractBearerToken(c: Context<AppContext>): string | null {
  const auth = c.req.header('Authorization') ?? ''
  const spaceIdx = auth.indexOf(' ')
  if (spaceIdx === -1) return null
  const scheme = auth.slice(0, spaceIdx)
  const token = auth.slice(spaceIdx + 1).trim()
  if (scheme.toLowerCase() !== 'bearer' || !token) return null
  return token
}

async function verifyClaims(c: Context<AppContext>): Promise<IdentityClaims> {
  const token = extractBearerToken(c)
  if (!token) {
    throw new ApiError(401, 'unauthenticated', 'Send Authorization: Bearer <token>.')
  }

  const demo = demoClaimsFor(token, c.env)
  if (demo) return demo

  if (c.env.WORKOS_CLIENT_ID?.trim()) {
    return verifyWorkosJwt(token, c.env, c.get('now'))
  }

  if (demoRequested(c.env)) {
    throw new ApiError(401, 'invalid_token', 'The Bearer token is not valid.')
  }

  throw new ApiError(
    503,
    'auth_not_configured',
    'Authentication is not configured. Set up WorkOS, or set FLOWFOKUS_DEMO_MODE=true in local development.',
  )
}

async function resolveLocalUser(c: Context<AppContext>, claims: IdentityClaims): Promise<UserRow> {
  const db = c.get('db')
  const rows = await db
    .select()
    .from(users)
    .where(eq(users.workosId, claims.userWorkosId))
    .limit(1)
  const user = rows[0]
  if (!user) {
    throw new ApiError(
      503,
      'auth_unavailable',
      claims.demo
        ? 'The demo user is missing. Run local D1 seed.'
        : 'This WorkOS user has no local record yet.',
    )
  }
  if (user.workosDeletedAt !== null) {
    throw new ApiError(401, 'invalid_token', 'This WorkOS user was deleted.')
  }
  return user
}

async function resolveOrganizationByHeader(c: Context<AppContext>): Promise<OrganizationRow> {
  const slug = c.req.header(ORGANIZATION_HEADER)?.trim().toLowerCase() ?? ''
  if (!slug) {
    throw new ApiError(
      400,
      'organization_required',
      `Send the ${ORGANIZATION_HEADER} header with the gym slug.`,
    )
  }
  const rows = await c
    .get('db')
    .select()
    .from(organizations)
    .where(eq(organizations.slug, slug))
    .limit(1)
  const org = rows[0]
  if (!org) {
    throw new ApiError(404, 'not_found', 'The organization was not found.')
  }
  return org
}

async function resolveGymSiteOrganizationByHeader(c: Context<AppContext>): Promise<OrganizationRow> {
  const slug = c.req.header(ORGANIZATION_HEADER)?.trim().toLowerCase() ?? ''
  if (!slug) {
    throw new ApiError(
      400,
      'organization_required',
      `Send the ${ORGANIZATION_HEADER} header with the gym slug.`,
    )
  }
  const rows = await c
    .get('db')
    .select({ organization: organizations })
    .from(organizations)
    .innerJoin(
      features,
      and(
        eq(features.organizationId, organizations.id),
        eq(features.key, 'gym_site'),
        or(eq(features.state, 'on'), and(eq(features.state, 'labs'), eq(features.enabled, true))),
      ),
    )
    .where(eq(organizations.slug, slug))
    .limit(1)
  const org = rows[0]?.organization
  if (!org) {
    throw new ApiError(404, 'not_found', 'The organization was not found.')
  }
  return org
}

export const requireStaffUser: MiddlewareHandler<AppContext> = async (c, next) => {
  const claims = await verifyClaims(c)
  const user = await resolveLocalUser(c, claims)
  c.set('claims', claims)
  c.set('user', user)
  c.set('permissions', claims.permissions)
  c.set('demo', claims.demo)
  await next()
}

export const requireStaff: MiddlewareHandler<AppContext> = async (c, next) => {
  const claims = await verifyClaims(c)
  const organization = await resolveOrganizationByHeader(c)
  if (!organization.workosId || organization.workosId !== claims.organizationWorkosId) {
    throw new ApiError(403, 'organization_mismatch', 'This session has no staff access to this organization.')
  }
  const user = await resolveLocalUser(c, claims)
  if (!claims.demo && claims.role) {
    const db = c.get('db')
    const existing = await db
      .select()
      .from(organizationMemberships)
      .where(
        and(
          eq(organizationMemberships.organizationId, organization.id),
          eq(organizationMemberships.userId, user.id),
          isNull(organizationMemberships.workosDeletedAt),
        ),
      )
      .limit(1)
    const nowIso = c.get('now').toISOString()
    if (existing[0]) {
      if (existing[0].role !== claims.role || existing[0].status !== 'active') {
        await db
          .update(organizationMemberships)
          .set({ role: claims.role, status: 'active', updatedAt: nowIso })
          .where(eq(organizationMemberships.id, existing[0].id))
      }
    } else {
      await db.insert(organizationMemberships).values({
        id: crypto.randomUUID(),
        organizationId: organization.id,
        userId: user.id,
        role: claims.role,
        status: 'active',
        createdAt: nowIso,
        updatedAt: nowIso,
      })
    }
  }

  c.set('claims', claims)
  c.set('organization', organization)
  c.set('user', user)
  c.set('permissions', claims.permissions)
  c.set('demo', claims.demo)
  await next()
}

export function requirePermission(permission: Permission): MiddlewareHandler<AppContext> {
  return async (c, next) => {
    const perms = c.get('permissions') ?? []
    if (!perms.includes(permission)) {
      throw new ApiError(403, 'forbidden', `This action needs the ${permission} permission.`)
    }
    await next()
  }
}

export const requireMemberUser: MiddlewareHandler<AppContext> = async (c, next) => {
  const claims = await verifyClaims(c)
  if (claims.demo) {
    throw new ApiError(403, 'forbidden', 'Demo actors are staff only and have no member access.')
  }
  const organization = await resolveGymSiteOrganizationByHeader(c)
  const db = c.get('db')

  let existing = await db
    .select()
    .from(users)
    .where(eq(users.workosId, claims.userWorkosId))
    .limit(1)

  if (!existing[0]) {
    try {
      const remote = await WorkosApiClient.fromEnv(c.env).getUser(claims.userWorkosId)
      const nowIso = c.get('now').toISOString()
      await db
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
        .onConflictDoNothing()
      existing = await db.select().from(users).where(eq(users.workosId, claims.userWorkosId)).limit(1)
    } catch {
      throw new ApiError(503, 'auth_unavailable', 'Your account could not be loaded from WorkOS. Try again in a moment.')
    }
  }

  const user = existing[0]
  if (!user) {
    throw new ApiError(503, 'auth_unavailable', 'Your account could not be loaded from WorkOS. Try again in a moment.')
  }
  if (user.workosDeletedAt !== null) {
    throw new ApiError(401, 'invalid_token', 'This WorkOS user was deleted.')
  }

  c.set('claims', claims)
  c.set('organization', organization)
  c.set('user', user)
  c.set('permissions', [])
  c.set('demo', false)
  await next()
}

export const requireMember: MiddlewareHandler<AppContext> = async (c, next) => {
  await requireMemberUser(c, async () => {
    const organization = getStaffOrganization(c)
    const user = getActor(c)
    const rows = await c
      .get('db')
      .select()
      .from(members)
      .where(and(eq(members.organizationId, organization.id), eq(members.userId, user.id)))
      .limit(1)
    const member = rows[0]
    if (!member) {
      throw new ApiError(
        403,
        'member_not_linked',
        `Your sign-in is not linked to a member of ${organization.name} yet. Enter the code from the front desk.`,
      )
    }
    c.set('member', member)
    await next()
  })
}

export function getStaffOrganization(c: Context<AppContext>): OrganizationRow {
  const org = c.get('organization')
  if (!org) throw new ApiError(500, 'internal_error', 'Something went wrong.')
  return org
}

export function getActor(c: Context<AppContext>): UserRow {
  const user = c.get('user')
  if (!user) throw new ApiError(500, 'internal_error', 'Something went wrong.')
  return user
}

export function getMember(c: Context<AppContext>): MemberRow {
  const member = c.get('member')
  if (!member) throw new ApiError(500, 'internal_error', 'Something went wrong.')
  return member
}

export function formatActorName(user: Pick<UserRow, 'firstName' | 'lastName' | 'email'>): string {
  const parts = [user.firstName, user.lastName].filter((part): part is string => Boolean(part && part.trim()))
  return parts.length > 0 ? parts.join(' ') : user.email
}
