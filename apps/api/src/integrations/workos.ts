import type { Permission } from '@flowfokus/api'
import { Context, DateTime, Effect, Layer, Option, Predicate, Schema } from 'effect'
import { ApiEnv, type IdentityClaims, isLocalEnv } from '../env.ts'
import { type ApiError, apiError } from '../http/errors.ts'

const DEFAULT_WORKOS_API_BASE = 'https://api.workos.com'
const LEEWAY_SECONDS = 5
const WEBHOOK_TOLERANCE_MS = 180_000
const MIN_SECRET_LENGTH = 16
const JWKS_TTL_MS = 300_000

const JwkKeySchema = Schema.Struct({
  kid: Schema.optional(Schema.String),
  kty: Schema.optional(Schema.String),
  alg: Schema.optional(Schema.String),
  n: Schema.optional(Schema.String),
  e: Schema.optional(Schema.String),
})

const JwksDocumentSchema = Schema.Struct({
  keys: Schema.optional(Schema.Array(JwkKeySchema)),
})

const JsonRecordSchema = Schema.Record(Schema.String, Schema.Unknown)
const JsonRecordFromString = Schema.fromJsonString(JsonRecordSchema)
const decodeJsonRecordOption = Schema.decodeUnknownOption(JsonRecordFromString)
const decodeJwksOption = Schema.decodeUnknownOption(JwksDocumentSchema)

type JwkKey = typeof JwkKeySchema.Type

const jwksCache = new Map<string, { keys: readonly JwkKey[]; fetchedAt: number }>()

function base64UrlDecode(input: string): Uint8Array {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (input.length % 4)) % 4)
  const binary = atob(padded)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i)
  }
  return bytes
}

function parseJsonObject(bytes: Uint8Array): Record<string, unknown> | null {
  return Option.getOrNull(decodeJsonRecordOption(new TextDecoder().decode(bytes)))
}

function isPublicHttpsUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw)
    if (parsed.protocol !== 'https:') return false
    const host = parsed.hostname.toLowerCase()
    if (host === 'localhost' || host === '127.0.0.1' || host === '::1') return false
    return true
  } catch {
    return false
  }
}

export function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  }
  return diff === 0
}

const hmacSha256Hex = Effect.fnUntraced(function* (secret: string, message: string) {
  return yield* Effect.promise(async () => {
    const key = await crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode(secret),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign'],
    )
    const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message))
    return Array.from(new Uint8Array(mac))
      .map((byte) => byte.toString(16).padStart(2, '0'))
      .join('')
  })
})

export async function signWorkosWebhook(body: string, secret: string, at: Date): Promise<string> {
  const timestamp = at.getTime()
  const digest = await Effect.runPromise(hmacSha256Hex(secret, `${timestamp}.${body}`))
  return `t=${timestamp}, v1=${digest}`
}

export interface WorkosRole {
  slug: string
  name: string
  permissions: Permission[]
}

export interface WorkosInvitation {
  id: string
  email: string
  role_slug: string | null
  state: string
  expires_at: string | null
  accept_invitation_url: string | null
}

export interface WorkosUserRecord {
  id: string
  email: string
  first_name?: string | null
  last_name?: string | null
  updated_at?: string | null
}

export class Workos extends Context.Service<
  Workos,
  {
    verifyJwt(token: string): Effect.Effect<IdentityClaims, ApiError>
    readonly requireWebhookSecret: Effect.Effect<string, ApiError>
    verifyWebhookSignature(body: string, header: string | undefined, secret: string): Effect.Effect<void, ApiError>
    getUser(id: string): Effect.Effect<WorkosUserRecord, ApiError>
    listRoles(organizationWorkosId: string): Effect.Effect<WorkosRole[], ApiError>
    listInvitations(organizationWorkosId: string): Effect.Effect<WorkosInvitation[], ApiError>
    createInvitation(input: {
      email: string
      organizationId: string
      roleSlug: string
      inviterUserId?: string
    }): Effect.Effect<Record<string, unknown>, ApiError>
    revokeInvitation(id: string): Effect.Effect<void, ApiError>
    updateMembershipRole(workosMembershipId: string, roleSlug: string): Effect.Effect<Record<string, unknown>, ApiError>
    deleteMembership(workosMembershipId: string): Effect.Effect<void, ApiError>
  }
>()('flowfokus/api/Workos') {
  static readonly layer: Layer.Layer<Workos, never, ApiEnv> = Layer.effect(
    Workos,
    Effect.gen(function* () {
      const env = yield* ApiEnv

      const fetchJwks = Effect.fn('Workos.fetchJwks')(function* (url: string, force = false) {
        const now = yield* DateTime.now
        const nowMs = DateTime.toEpochMillis(now)
        const cached = jwksCache.get(url)
        if (!force && cached && nowMs - cached.fetchedAt < JWKS_TTL_MS) {
          return cached.keys
        }
        const response = yield* Effect.tryPromise({
          try: () => fetch(url, { headers: { Accept: 'application/json' } }),
          catch: () => apiError(503, 'auth_unavailable', 'WorkOS signing keys could not be loaded.'),
        })
        if (!response.ok) {
          return yield* apiError(503, 'auth_unavailable', 'WorkOS signing keys could not be loaded.')
        }
        const raw = yield* Effect.tryPromise({
          try: () => response.json(),
          catch: () => apiError(503, 'auth_unavailable', 'WorkOS signing keys could not be loaded.'),
        })
        const doc = Option.getOrUndefined(decodeJwksOption(raw))
        const keys = doc?.keys ?? []
        jwksCache.set(url, { keys, fetchedAt: nowMs })
        return keys
      })

      const verifyJwt = Effect.fn('Workos.verifyJwt')(function* (token: string): Effect.fn.Return<IdentityClaims, ApiError> {
        const clientId = env.WORKOS_CLIENT_ID?.trim() ?? ''
        if (!clientId) {
          return yield* apiError(503, 'auth_unavailable', 'WORKOS_CLIENT_ID is not set.')
        }

        const issuer = env.WORKOS_ISSUER?.trim() || `${DEFAULT_WORKOS_API_BASE}/user_management/${clientId}`
        const jwksUrl = env.WORKOS_JWKS_URL?.trim() || `${DEFAULT_WORKOS_API_BASE}/sso/jwks/${clientId}`

        if (!isLocalEnv(env)) {
          if (!isPublicHttpsUrl(issuer) || !isPublicHttpsUrl(jwksUrl)) {
            return yield* apiError(
              503,
              'auth_unavailable',
              'WORKOS_ISSUER and WORKOS_JWKS_URL must be public HTTPS URLs in production.',
            )
          }
          if (env.WORKOS_VERIFIED !== 'true') {
            return yield* apiError(
              503,
              'auth_unavailable',
              'WorkOS sign-in is not verified for this environment yet. Protected actions stay turned off.',
            )
          }
        }

        const segments = token.split('.')
        if (segments.length !== 3) {
          return yield* apiError(401, 'invalid_token', 'The access token is not valid.')
        }
        const [headerPart, payloadPart, signaturePart] = segments
        if (!headerPart || !payloadPart || !signaturePart) {
          return yield* apiError(401, 'invalid_token', 'The access token is not valid.')
        }

        const header = yield* Effect.try({
          try: () => parseJsonObject(base64UrlDecode(headerPart)),
          catch: () => apiError(401, 'invalid_token', 'The access token is not valid.'),
        })
        const payload = yield* Effect.try({
          try: () => parseJsonObject(base64UrlDecode(payloadPart)),
          catch: () => apiError(401, 'invalid_token', 'The access token is not valid.'),
        })
        if (!header || !payload || header.alg !== 'RS256') {
          return yield* apiError(401, 'invalid_token', 'The access token is not valid.')
        }

        const kid = Predicate.isString(header.kid) ? header.kid : undefined
        let keys = yield* fetchJwks(jwksUrl)
        let jwk = keys.find((candidate) => (kid ? candidate.kid === kid : candidate.kty === 'RSA'))
        if (!jwk && kid) {
          keys = yield* fetchJwks(jwksUrl, true)
          jwk = keys.find((candidate) => candidate.kid === kid)
        }
        if (!jwk || !jwk.n || !jwk.e) {
          return yield* apiError(401, 'invalid_token', 'The access token signing key is not recognized.')
        }

        const jwkN = jwk.n
        const jwkE = jwk.e
        const verified = yield* Effect.tryPromise({
          try: async () => {
            const key = await crypto.subtle.importKey(
              'jwk',
              { kty: 'RSA', n: jwkN, e: jwkE, alg: 'RS256', ext: true },
              { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
              false,
              ['verify'],
            )
            const signingInput = new TextEncoder().encode(`${headerPart}.${payloadPart}`)
            const signatureBytes = base64UrlDecode(signaturePart)
            return crypto.subtle.verify(
              'RSASSA-PKCS1-v1_5',
              key,
              signatureBytes.buffer as ArrayBuffer,
              signingInput.buffer as ArrayBuffer,
            )
          },
          catch: () => apiError(401, 'invalid_token', 'The access token signature is not valid.'),
        }).pipe(Effect.catch(() => Effect.succeed(false)))

        if (!verified) {
          return yield* apiError(401, 'invalid_token', 'The access token signature is not valid.')
        }

        const now = yield* DateTime.now
        const nowSeconds = Math.floor(DateTime.toEpochMillis(now) / 1000)
        const exp = Predicate.isNumber(payload.exp) ? payload.exp : null
        const iat = Predicate.isNumber(payload.iat) ? payload.iat : null
        const iss = Predicate.isString(payload.iss) ? payload.iss : null
        const sub = Predicate.isString(payload.sub) ? payload.sub : null
        const sid = Predicate.isString(payload.sid) ? payload.sid : null

        if (!sub || !sid || !iss || exp === null || iat === null) {
          return yield* apiError(401, 'invalid_token', 'The access token is missing required claims.')
        }
        if (iss !== issuer) {
          return yield* apiError(401, 'invalid_token', 'The access token issuer does not match.')
        }
        if (exp + LEEWAY_SECONDS < nowSeconds) {
          return yield* apiError(401, 'invalid_token', 'The access token has expired.')
        }
        if (iat - LEEWAY_SECONDS > nowSeconds) {
          return yield* apiError(401, 'invalid_token', 'The access token is not valid yet.')
        }

        const aud = payload.aud
        const azp = payload.azp
        if (aud !== undefined) {
          const audiences = Array.isArray(aud) ? aud : [aud]
          if (!audiences.includes(clientId)) {
            return yield* apiError(401, 'invalid_token', 'The access token audience does not match.')
          }
        }
        if (Predicate.isString(azp) && azp !== clientId) {
          return yield* apiError(401, 'invalid_token', 'The access token client does not match.')
        }

        const rawPermissions = Array.isArray(payload.permissions) ? payload.permissions : []
        const permissions = [...new Set(rawPermissions.filter((item): item is Permission => Predicate.isString(item)))]
        const organizationWorkosId = Predicate.isString(payload.org_id) && payload.org_id ? payload.org_id : null
        const role = Predicate.isString(payload.role) && payload.role ? payload.role : null

        return {
          userWorkosId: sub,
          organizationWorkosId,
          permissions,
          role,
          demo: false,
        }
      })

      const requireWebhookSecret = Effect.gen(function* () {
        const secret = env.WORKOS_WEBHOOK_SECRET ?? ''
        if (!secret) {
          return yield* apiError(
            503,
            'workos_unavailable',
            'WORKOS_WEBHOOK_SECRET is not set. WorkOS webhooks are turned off.',
          )
        }
        if (secret.length < MIN_SECRET_LENGTH) {
          return yield* apiError(503, 'workos_unavailable', 'WORKOS_WEBHOOK_SECRET is too short.')
        }
        if (!isLocalEnv(env) && env.WORKOS_VERIFIED !== 'true') {
          return yield* apiError(
            503,
            'workos_unavailable',
            'WorkOS is not verified for this environment yet. Webhooks stay turned off.',
          )
        }
        return secret
      }).pipe(Effect.withSpan('Workos.requireWebhookSecret'))

      const verifyWebhookSignature = Effect.fn('Workos.verifyWebhookSignature')(function* (
        body: string,
        header: string | undefined,
        secret: string,
      ) {
        if (!header || !header.trim()) {
          return yield* apiError(400, 'bad_request', 'Send the WorkOS-Signature header.')
        }
        const pairs = header.split(',').map((part) => {
          const idx = part.indexOf('=')
          return idx === -1 ? [part.trim(), ''] : [part.slice(0, idx).trim(), part.slice(idx + 1).trim()]
        })
        const timestamp = pairs.find(([k]) => k === 't')?.[1] ?? ''
        const signatures = pairs
          .filter(([k, v]) => k === 'v1' && v !== undefined && /^[0-9a-fA-F]{64}$/.test(v))
          .map(([, v]) => (v ?? '').toLowerCase())

        if (!/^\d{1,15}$/.test(timestamp) || signatures.length === 0) {
          return yield* apiError(400, 'bad_request', 'The WorkOS-Signature header is malformed.')
        }

        const now = yield* DateTime.now
        const issuedAtMs = Number.parseInt(timestamp, 10)
        if (Math.abs(DateTime.toEpochMillis(now) - issuedAtMs) > WEBHOOK_TOLERANCE_MS) {
          return yield* apiError(400, 'bad_request', 'The webhook timestamp is outside the allowed window.')
        }

        const expected = yield* hmacSha256Hex(secret, `${timestamp}.${body}`)
        if (!signatures.some((sig) => constantTimeEqual(sig, expected))) {
          return yield* apiError(400, 'bad_request', 'The webhook signature does not match.')
        }
      })

      const resolveApiConfig = Effect.fnUntraced(function* () {
        const apiKey = env.WORKOS_API_KEY?.trim() ?? ''
        if (!apiKey) {
          return yield* apiError(503, 'workos_unavailable', 'WORKOS_API_KEY is not set.')
        }
        const baseUrl = env.WORKOS_API_BASE_URL?.trim().replace(/\/+$/, '') || DEFAULT_WORKOS_API_BASE
        if (!isLocalEnv(env)) {
          if (baseUrl !== DEFAULT_WORKOS_API_BASE) {
            return yield* apiError(
              503,
              'workos_unavailable',
              `WORKOS_API_BASE_URL must be ${DEFAULT_WORKOS_API_BASE} in production.`,
            )
          }
          if (env.WORKOS_VERIFIED !== 'true') {
            return yield* apiError(
              503,
              'workos_unavailable',
              'WorkOS is not verified for this environment yet. Sync stays turned off.',
            )
          }
        }
        return { apiKey, baseUrl }
      })

      const request = Effect.fn('Workos.request')(function* (
        method: string,
        path: string,
        body?: unknown,
      ): Effect.fn.Return<Record<string, unknown>, ApiError> {
        const { apiKey, baseUrl } = yield* resolveApiConfig()
        const response = yield* Effect.tryPromise({
          try: () =>
            fetch(`${baseUrl}${path}`, {
              method,
              headers: {
                Authorization: `Bearer ${apiKey}`,
                Accept: 'application/json',
                ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
              },
              ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
            }),
          catch: () => apiError(503, 'workos_unavailable', 'WorkOS is not available. Try again in a moment.'),
        })

        if (response.status === 204) return {}
        const text = yield* Effect.tryPromise({
          try: () => response.text(),
          catch: () => apiError(503, 'workos_unavailable', 'WorkOS is not available. Try again in a moment.'),
        })

        if (response.ok) {
          if (!text.trim()) return {}
          return Option.getOrElse(decodeJsonRecordOption(text), () => ({}))
        }

        if (response.status === 400 || response.status === 409 || response.status === 422) {
          const parsed = Option.getOrUndefined(decodeJsonRecordOption(text))
          const msg =
            parsed && Predicate.isString(parsed.message) && parsed.message.trim()
              ? `WorkOS refused the change: ${parsed.message.slice(0, 200)}`
              : 'WorkOS refused the change.'
          return yield* apiError(422, 'workos_rejected', msg)
        }

        if (response.status === 404) {
          return yield* apiError(404, 'not_found', 'The WorkOS record was not found.')
        }

        return yield* apiError(503, 'workos_unavailable', 'WorkOS is not available. Try again in a moment.')
      })

      const getUser = Effect.fn('Workos.getUser')(function* (id: string) {
        const doc = yield* request('GET', `/user_management/users/${encodeURIComponent(id)}`)
        return {
          id: Predicate.isString(doc.id) ? doc.id : id,
          email: Predicate.isString(doc.email) ? doc.email : '',
          first_name: Predicate.isString(doc.first_name) ? doc.first_name : null,
          last_name: Predicate.isString(doc.last_name) ? doc.last_name : null,
          updated_at: Predicate.isString(doc.updated_at) ? doc.updated_at : null,
        }
      })

      const listRoles = Effect.fn('Workos.listRoles')(function* (organizationWorkosId: string) {
        const envDoc = yield* request('GET', '/authorization/roles')
        const envRoles: unknown[] = Array.isArray(envDoc.data) ? envDoc.data : []
        const customDoc = yield* request(
          'GET',
          `/authorization/organizations/${encodeURIComponent(organizationWorkosId)}/roles`,
        ).pipe(
          Effect.catchTag('ApiError', (err) =>
            err.status === 404 ? Effect.succeed<Record<string, unknown>>({}) : Effect.fail(err),
          ),
        )
        const customRoles: unknown[] = Array.isArray(customDoc.data) ? customDoc.data : []

        const bySlug = new Map<string, WorkosRole>()
        for (const raw of [...envRoles, ...customRoles]) {
          if (!Predicate.isObject(raw)) continue
          const item = raw as Record<string, unknown>
          if (!Predicate.isString(item.slug)) continue
          const perms = Array.isArray(item.permissions)
            ? item.permissions.filter((p): p is Permission => Predicate.isString(p))
            : []
          bySlug.set(item.slug, {
            slug: item.slug,
            name: Predicate.isString(item.name) && item.name ? item.name : item.slug,
            permissions: perms,
          })
        }
        return [...bySlug.values()]
      })

      const listInvitations = Effect.fn('Workos.listInvitations')(function* (organizationWorkosId: string) {
        const doc = yield* request(
          'GET',
          `/user_management/invitations?organization_id=${encodeURIComponent(organizationWorkosId)}&limit=100`,
        )
        const rows: unknown[] = Array.isArray(doc.data) ? doc.data : []
        return rows
          .filter((item): item is Record<string, unknown> => Predicate.isObject(item))
          .map((item) => ({
            id: Predicate.isString(item.id) ? item.id : '',
            email: Predicate.isString(item.email) ? item.email : '',
            role_slug: Predicate.isString(item.role_slug) ? item.role_slug : null,
            state: Predicate.isString(item.state) ? item.state : 'pending',
            expires_at: Predicate.isString(item.expires_at) ? item.expires_at : null,
            accept_invitation_url: Predicate.isString(item.accept_invitation_url) ? item.accept_invitation_url : null,
          }))
      })

      const createInvitation = Effect.fn('Workos.createInvitation')(function* (input: {
        email: string
        organizationId: string
        roleSlug: string
        inviterUserId?: string
      }) {
        return yield* request('POST', '/user_management/invitations', {
          email: input.email,
          organization_id: input.organizationId,
          role_slug: input.roleSlug,
          ...(input.inviterUserId ? { inviter_user_id: input.inviterUserId } : {}),
        })
      })

      const revokeInvitation = Effect.fn('Workos.revokeInvitation')(function* (id: string) {
        yield* request('POST', `/user_management/invitations/${encodeURIComponent(id)}/revoke`)
      })

      const updateMembershipRole = Effect.fn('Workos.updateMembershipRole')(function* (
        workosMembershipId: string,
        roleSlug: string,
      ) {
        return yield* request(
          'PUT',
          `/user_management/organization_memberships/${encodeURIComponent(workosMembershipId)}`,
          { role_slug: roleSlug },
        )
      })

      const deleteMembership = Effect.fn('Workos.deleteMembership')(function* (workosMembershipId: string) {
        yield* request('DELETE', `/user_management/organization_memberships/${encodeURIComponent(workosMembershipId)}`)
      })

      return Workos.of({
        verifyJwt,
        requireWebhookSecret,
        verifyWebhookSignature,
        getUser,
        listRoles,
        listInvitations,
        createInvitation,
        revokeInvitation,
        updateMembershipRole,
        deleteMembership,
      })
    }),
  )
}
