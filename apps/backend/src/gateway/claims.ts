import type { Permission } from '@flowfokus/api'
import { eq } from 'drizzle-orm'
import { Effect } from 'effect'
import type { Context } from 'hono'
import { Directory } from '../directory/client.ts'
import { users } from '../directory/schema.ts'
import { ApiEnv, type EnvBindings, isLocalEnv } from '../env.ts'
import { type ApiError, apiError } from '../http/errors.ts'
import { constantTimeEqual, Workos } from '../integrations/workos.ts'
import type { IdentityClaims } from '../integrations/workos/claims.ts'
import type { GatewayContext } from './runtime.ts'

export const ORGANIZATION_HEADER = 'Flowfokus-Organization'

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

function extractBearerToken(c: Context<GatewayContext>): string | null {
  const auth = c.req.header('Authorization') ?? ''
  const spaceIdx = auth.indexOf(' ')
  if (spaceIdx === -1) return null
  const scheme = auth.slice(0, spaceIdx)
  const token = auth.slice(spaceIdx + 1).trim()
  if (scheme.toLowerCase() !== 'bearer' || !token) return null
  return token
}

export const verifyClaims = Effect.fn('Auth.verifyClaims')(function* (c: Context<GatewayContext>) {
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

export const resolveLocalUser = Effect.fn('Auth.resolveLocalUser')(function* (claims: IdentityClaims) {
  const directory = yield* Directory
  const rows = yield* directory.query((db) =>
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

export const organizationSlug = Effect.fnUntraced(function* (
  c: Context<GatewayContext>,
): Effect.fn.Return<string, ApiError> {
  const slug = c.req.header(ORGANIZATION_HEADER)?.trim().toLowerCase() ?? ''
  if (!slug) {
    return yield* apiError(
      400,
      'organization_required',
      `Send the ${ORGANIZATION_HEADER} header with the organization slug.`,
    )
  }
  return slug
})
