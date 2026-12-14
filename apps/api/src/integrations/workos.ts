import type { Permission } from '@flowfokus/api'
import type { EnvBindings, IdentityClaims } from '../env.ts'
import { isLocalEnv } from '../env.ts'
import { ApiError } from '../http/errors.ts'

const DEFAULT_WORKOS_API_BASE = 'https://api.workos.com'
const LEEWAY_SECONDS = 5
const WEBHOOK_TOLERANCE_MS = 180_000
const MIN_SECRET_LENGTH = 16

interface JwkKey {
  kid?: string
  kty?: string
  alg?: string
  n?: string
  e?: string
}

interface JwksDocument {
  keys?: JwkKey[]
}

const jwksCache = new Map<string, { keys: JwkKey[]; fetchedAt: number }>()
const JWKS_TTL_MS = 300_000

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
  try {
    const parsed: unknown = JSON.parse(new TextDecoder().decode(bytes))
    if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>
    }
    return null
  } catch {
    return null
  }
}

async function fetchJwks(url: string, force = false): Promise<JwkKey[]> {
  const cached = jwksCache.get(url)
  if (!force && cached && Date.now() - cached.fetchedAt < JWKS_TTL_MS) {
    return cached.keys
  }
  let response: Response
  try {
    response = await fetch(url, { headers: { Accept: 'application/json' } })
  } catch {
    throw new ApiError(503, 'auth_unavailable', 'WorkOS signing keys could not be loaded.')
  }
  if (!response.ok) {
    throw new ApiError(503, 'auth_unavailable', 'WorkOS signing keys could not be loaded.')
  }
  const doc = (await response.json()) as JwksDocument
  const keys = Array.isArray(doc.keys) ? doc.keys : []
  jwksCache.set(url, { keys, fetchedAt: Date.now() })
  return keys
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

export async function verifyWorkosJwt(
  token: string,
  env: EnvBindings,
  now: Date,
): Promise<IdentityClaims> {
  const clientId = env.WORKOS_CLIENT_ID?.trim() ?? ''
  if (!clientId) {
    throw new ApiError(503, 'auth_unavailable', 'WORKOS_CLIENT_ID is not set.')
  }

  const issuer = env.WORKOS_ISSUER?.trim() || `${DEFAULT_WORKOS_API_BASE}/user_management/${clientId}`
  const jwksUrl = env.WORKOS_JWKS_URL?.trim() || `${DEFAULT_WORKOS_API_BASE}/sso/jwks/${clientId}`

  if (!isLocalEnv(env)) {
    if (!isPublicHttpsUrl(issuer) || !isPublicHttpsUrl(jwksUrl)) {
      throw new ApiError(503, 'auth_unavailable', 'WORKOS_ISSUER and WORKOS_JWKS_URL must be public HTTPS URLs in production.')
    }
    if (env.WORKOS_VERIFIED !== 'true') {
      throw new ApiError(503, 'auth_unavailable', 'WorkOS sign-in is not verified for this environment yet. Protected actions stay turned off.')
    }
  }

  const segments = token.split('.')
  if (segments.length !== 3) {
    throw new ApiError(401, 'invalid_token', 'The access token is not valid.')
  }
  const [headerPart, payloadPart, signaturePart] = segments
  if (!headerPart || !payloadPart || !signaturePart) {
    throw new ApiError(401, 'invalid_token', 'The access token is not valid.')
  }

  const header = parseJsonObject(base64UrlDecode(headerPart))
  const payload = parseJsonObject(base64UrlDecode(payloadPart))
  if (!header || !payload || header.alg !== 'RS256') {
    throw new ApiError(401, 'invalid_token', 'The access token is not valid.')
  }

  const kid = typeof header.kid === 'string' ? header.kid : undefined
  let keys = await fetchJwks(jwksUrl)
  let jwk = keys.find((candidate) => (kid ? candidate.kid === kid : candidate.kty === 'RSA'))
  if (!jwk && kid) {
    keys = await fetchJwks(jwksUrl, true)
    jwk = keys.find((candidate) => candidate.kid === kid)
  }
  if (!jwk || !jwk.n || !jwk.e) {
    throw new ApiError(401, 'invalid_token', 'The access token signing key is not recognized.')
  }

  let verified = false
  try {
    const key = await crypto.subtle.importKey(
      'jwk',
      { kty: 'RSA', n: jwk.n, e: jwk.e, alg: 'RS256', ext: true },
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['verify'],
    )
    const signingInput = new TextEncoder().encode(`${headerPart}.${payloadPart}`)
    const signatureBytes = base64UrlDecode(signaturePart)
    verified = await crypto.subtle.verify(
      'RSASSA-PKCS1-v1_5',
      key,
      signatureBytes.buffer as ArrayBuffer,
      signingInput.buffer as ArrayBuffer,
    )
  } catch {
    verified = false
  }
  if (!verified) {
    throw new ApiError(401, 'invalid_token', 'The access token signature is not valid.')
  }

  const nowSeconds = Math.floor(now.getTime() / 1000)
  const exp = typeof payload.exp === 'number' ? payload.exp : null
  const iat = typeof payload.iat === 'number' ? payload.iat : null
  const iss = typeof payload.iss === 'string' ? payload.iss : null
  const sub = typeof payload.sub === 'string' ? payload.sub : null
  const sid = typeof payload.sid === 'string' ? payload.sid : null

  if (!sub || !sid || !iss || exp === null || iat === null) {
    throw new ApiError(401, 'invalid_token', 'The access token is missing required claims.')
  }
  if (iss !== issuer) {
    throw new ApiError(401, 'invalid_token', 'The access token issuer does not match.')
  }
  if (exp + LEEWAY_SECONDS < nowSeconds) {
    throw new ApiError(401, 'invalid_token', 'The access token has expired.')
  }
  if (iat - LEEWAY_SECONDS > nowSeconds) {
    throw new ApiError(401, 'invalid_token', 'The access token is not valid yet.')
  }

  const aud = payload.aud
  const azp = payload.azp
  if (aud !== undefined) {
    const audiences = Array.isArray(aud) ? aud : [aud]
    if (!audiences.includes(clientId)) {
      throw new ApiError(401, 'invalid_token', 'The access token audience does not match.')
    }
  }
  if (typeof azp === 'string' && azp !== clientId) {
    throw new ApiError(401, 'invalid_token', 'The access token client does not match.')
  }

  const rawPermissions = Array.isArray(payload.permissions) ? payload.permissions : []
  const permissions = [...new Set(rawPermissions.filter((item): item is Permission => typeof item === 'string'))]
  const organizationWorkosId = typeof payload.org_id === 'string' && payload.org_id ? payload.org_id : null
  const role = typeof payload.role === 'string' && payload.role ? payload.role : null

  return {
    userWorkosId: sub,
    organizationWorkosId,
    permissions,
    role,
    demo: false,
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

async function hmacSha256Hex(secret: string, message: string): Promise<string> {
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
}

export function requireWebhookSecret(env: EnvBindings): string {
  const secret = env.WORKOS_WEBHOOK_SECRET ?? ''
  if (!secret) {
    throw new ApiError(503, 'workos_unavailable', 'WORKOS_WEBHOOK_SECRET is not set. WorkOS webhooks are turned off.')
  }
  if (secret.length < MIN_SECRET_LENGTH) {
    throw new ApiError(503, 'workos_unavailable', 'WORKOS_WEBHOOK_SECRET is too short.')
  }
  if (!isLocalEnv(env) && env.WORKOS_VERIFIED !== 'true') {
    throw new ApiError(503, 'workos_unavailable', 'WorkOS is not verified for this environment yet. Webhooks stay turned off.')
  }
  return secret
}

export async function signWorkosWebhook(body: string, secret: string, at: Date): Promise<string> {
  const timestamp = at.getTime()
  const digest = await hmacSha256Hex(secret, `${timestamp}.${body}`)
  return `t=${timestamp}, v1=${digest}`
}

export async function verifyWorkosWebhookSignature(
  body: string,
  header: string | undefined,
  secret: string,
  now: Date,
): Promise<void> {
  if (!header || !header.trim()) {
    throw new ApiError(400, 'bad_request', 'Send the WorkOS-Signature header.')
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
    throw new ApiError(400, 'bad_request', 'The WorkOS-Signature header is malformed.')
  }

  const issuedAtMs = Number.parseInt(timestamp, 10)
  if (Math.abs(now.getTime() - issuedAtMs) > WEBHOOK_TOLERANCE_MS) {
    throw new ApiError(400, 'bad_request', 'The webhook timestamp is outside the allowed window.')
  }

  const expected = await hmacSha256Hex(secret, `${timestamp}.${body}`)
  if (!signatures.some((sig) => constantTimeEqual(sig, expected))) {
    throw new ApiError(400, 'bad_request', 'The webhook signature does not match.')
  }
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

export class WorkosApiClient {
  readonly apiKey: string
  readonly baseUrl: string

  constructor(apiKey: string, baseUrl: string) {
    this.apiKey = apiKey
    this.baseUrl = baseUrl.replace(/\/+$/, '')
  }

  static fromEnv(env: EnvBindings): WorkosApiClient {
    const apiKey = env.WORKOS_API_KEY?.trim() ?? ''
    if (!apiKey) {
      throw new ApiError(503, 'workos_unavailable', 'WORKOS_API_KEY is not set.')
    }
    const baseUrl = env.WORKOS_API_BASE_URL?.trim().replace(/\/+$/, '') || DEFAULT_WORKOS_API_BASE
    if (!isLocalEnv(env)) {
      if (baseUrl !== DEFAULT_WORKOS_API_BASE) {
        throw new ApiError(503, 'workos_unavailable', `WORKOS_API_BASE_URL must be ${DEFAULT_WORKOS_API_BASE} in production.`)
      }
      if (env.WORKOS_VERIFIED !== 'true') {
        throw new ApiError(503, 'workos_unavailable', 'WorkOS is not verified for this environment yet. Sync stays turned off.')
      }
    }
    return new WorkosApiClient(apiKey, baseUrl)
  }

  private async request(method: string, path: string, body?: unknown): Promise<Record<string, unknown>> {
    let response: Response
    try {
      response = await fetch(`${this.baseUrl}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          Accept: 'application/json',
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      })
    } catch {
      throw new ApiError(503, 'workos_unavailable', 'WorkOS is not available. Try again in a moment.')
    }

    if (response.status === 204) return {}
    const text = await response.text()
    if (response.ok) {
      if (!text.trim()) return {}
      const parsed: unknown = JSON.parse(text)
      return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : {}
    }

    if (response.status === 400 || response.status === 409 || response.status === 422) {
      let msg = 'WorkOS refused the change.'
      try {
        const parsed = JSON.parse(text) as { message?: unknown }
        if (typeof parsed.message === 'string' && parsed.message.trim()) {
          msg = `WorkOS refused the change: ${parsed.message.slice(0, 200)}`
        }
      } catch {
        msg = 'WorkOS refused the change.'
      }
      throw new ApiError(422, 'workos_rejected', msg)
    }

    if (response.status === 404) {
      throw new ApiError(404, 'not_found', 'The WorkOS record was not found.')
    }

    throw new ApiError(503, 'workos_unavailable', 'WorkOS is not available. Try again in a moment.')
  }

  async getUser(id: string): Promise<WorkosUserRecord> {
    const doc = await this.request('GET', `/user_management/users/${encodeURIComponent(id)}`)
    return {
      id: typeof doc.id === 'string' ? doc.id : id,
      email: typeof doc.email === 'string' ? doc.email : '',
      first_name: typeof doc.first_name === 'string' ? doc.first_name : null,
      last_name: typeof doc.last_name === 'string' ? doc.last_name : null,
      updated_at: typeof doc.updated_at === 'string' ? doc.updated_at : null,
    }
  }

  async listRoles(organizationWorkosId: string): Promise<WorkosRole[]> {
    const envDoc = await this.request('GET', '/authorization/roles')
    const envRoles: unknown[] = Array.isArray(envDoc.data) ? (envDoc.data as unknown[]) : []
    let customRoles: unknown[] = []
    try {
      const orgDoc = await this.request(
        'GET',
        `/authorization/organizations/${encodeURIComponent(organizationWorkosId)}/roles`,
      )
      customRoles = Array.isArray(orgDoc.data) ? (orgDoc.data as unknown[]) : []
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 404)) throw error
    }

    const bySlug = new Map<string, WorkosRole>()
    for (const raw of [...envRoles, ...customRoles]) {
      if (typeof raw !== 'object' || raw === null) continue
      const item = raw as Record<string, unknown>
      if (typeof item.slug !== 'string') continue
      const perms = Array.isArray(item.permissions)
        ? item.permissions.filter((p): p is Permission => typeof p === 'string')
        : []
      bySlug.set(item.slug, {
        slug: item.slug,
        name: typeof item.name === 'string' && item.name ? item.name : item.slug,
        permissions: perms,
      })
    }
    return [...bySlug.values()]
  }

  async listInvitations(organizationWorkosId: string): Promise<WorkosInvitation[]> {
    const doc = await this.request(
      'GET',
      `/user_management/invitations?organization_id=${encodeURIComponent(organizationWorkosId)}&limit=100`,
    )
    const rows = Array.isArray(doc.data) ? doc.data : []
    return rows
      .filter((item): item is Record<string, unknown> => typeof item === 'object' && item !== null)
      .map((item) => ({
        id: typeof item.id === 'string' ? item.id : '',
        email: typeof item.email === 'string' ? item.email : '',
        role_slug: typeof item.role_slug === 'string' ? item.role_slug : null,
        state: typeof item.state === 'string' ? item.state : 'pending',
        expires_at: typeof item.expires_at === 'string' ? item.expires_at : null,
        accept_invitation_url: typeof item.accept_invitation_url === 'string' ? item.accept_invitation_url : null,
      }))
  }

  async createInvitation(input: {
    email: string
    organizationId: string
    roleSlug: string
    inviterUserId?: string
  }): Promise<Record<string, unknown>> {
    return this.request('POST', '/user_management/invitations', {
      email: input.email,
      organization_id: input.organizationId,
      role_slug: input.roleSlug,
      ...(input.inviterUserId ? { inviter_user_id: input.inviterUserId } : {}),
    })
  }

  async revokeInvitation(id: string): Promise<void> {
    await this.request('POST', `/user_management/invitations/${encodeURIComponent(id)}/revoke`)
  }

  async updateMembershipRole(workosMembershipId: string, roleSlug: string): Promise<Record<string, unknown>> {
    return this.request(
      'PUT',
      `/user_management/organization_memberships/${encodeURIComponent(workosMembershipId)}`,
      { role_slug: roleSlug },
    )
  }

  async deleteMembership(workosMembershipId: string): Promise<void> {
    await this.request(
      'DELETE',
      `/user_management/organization_memberships/${encodeURIComponent(workosMembershipId)}`,
    )
  }
}
