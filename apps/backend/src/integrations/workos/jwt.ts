import type { Permission } from '@flowfokus/api'
import { DateTime, Effect, Option, Predicate, Schema } from 'effect'
import { type EnvBindings, isLocalEnv } from '../../env.ts'
import { type ApiError, apiError } from '../../http/errors.ts'
import type { IdentityClaims } from './claims.ts'

const DEFAULT_WORKOS_API_BASE = 'https://api.workos.com'
const LEEWAY_SECONDS = 5
const JWKS_TTL_MS = 300_000
const JWKS_REFETCH_COOLDOWN_MS = 30_000

const JwkKeySchema = Schema.Struct({
  kid: Schema.optional(Schema.String),
  kty: Schema.optional(Schema.String),
  alg: Schema.optional(Schema.String),
  use: Schema.optional(Schema.String),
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

export function forgetSigningKeys(): void {
  jwksCache.clear()
}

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
    const host = parsed.hostname.toLowerCase().replace(/\.+$/, '')
    const isAddress = host.startsWith('[') || /^\d+(\.\d+){3}$/.test(host)
    return host.includes('.') && !host.endsWith('.localhost') && !isAddress
  } catch {
    return false
  }
}

const fetchJwks = Effect.fn('Workos.fetchJwks')(function* (url: string, force = false) {
  const now = yield* DateTime.now
  const nowMs = DateTime.toEpochMillis(now)
  const cached = jwksCache.get(url)
  const keepFor = force ? JWKS_REFETCH_COOLDOWN_MS : JWKS_TTL_MS
  if (cached && nowMs - cached.fetchedAt < keepFor) {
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
  const keys = (doc?.keys ?? []).filter(
    ({ kty, use, alg }) => kty === 'RSA' && (use === undefined || use === 'sig') && (alg === undefined || alg === 'RS256'),
  )
  jwksCache.set(url, { keys, fetchedAt: nowMs })
  return keys
})

export function makeVerifyJwt(env: EnvBindings) {
  return Effect.fn('Workos.verifyJwt')(function* (token: string): Effect.fn.Return<IdentityClaims, ApiError> {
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
    let jwk = keys.find((candidate) => !kid || candidate.kid === kid)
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
    const claimedClient = payload.client_id
    if ((Predicate.isString(azp) && azp !== clientId) || (claimedClient !== undefined && claimedClient !== clientId)) {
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
}
