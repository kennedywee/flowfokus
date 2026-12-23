import type { Permission } from '@flowfokus/api'
import { Effect, Option, Predicate, Schema } from 'effect'
import { type EnvBindings, isLocalEnv } from '../../env.ts'
import { type ApiError, apiError } from '../../http/errors.ts'

const DEFAULT_WORKOS_API_BASE = 'https://api.workos.com'
const JsonRecordFromString = Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown))
const decodeJsonRecordOption = Schema.decodeUnknownOption(JsonRecordFromString)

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
  email_verified?: boolean
  first_name?: string | null
  last_name?: string | null
  updated_at?: string | null
}

export interface WorkosOrganizationMembership {
  id: string
  user_id: string
  role_slug: string | null
  status: string
  updated_at: string | null
}

export interface WorkosOrganizationRecord {
  name: string
  updated_at: string | null
}

const isRecord = (value: unknown): value is Record<string, unknown> => Predicate.isObject(value) && !Array.isArray(value)
const readText = (value: unknown) => (Predicate.isString(value) && value ? value : null)

const readUser = (doc: Record<string, unknown>) => ({
  id: readText(doc.id) ?? '',
  email: readText(doc.email) ?? '',
  email_verified: doc.email_verified === true,
  first_name: readText(doc.first_name),
  last_name: readText(doc.last_name),
  updated_at: readText(doc.updated_at),
})

const isNextCursor = (value: unknown, seen: ReadonlySet<string>, count: number): value is string | null =>
  value === null || (Predicate.isString(value) && value !== '' && count > 0 && !seen.has(value))

const incompleteAnswer = (path: string) =>
  apiError(503, 'workos_unavailable', `WorkOS returned an incomplete answer for ${path}.`)

export function makeWorkosClient(env: EnvBindings) {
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

  // WHY: Sync removes staff who are missing from a list, so a list without a clear end must fail instead of looking complete.
  const list = Effect.fn('Workos.list')(function* (path: string, params: Record<string, string>) {
    const records: Record<string, unknown>[] = []
    const seen = new Set<string>()
    let after: string | null = null
    do {
      const query = new URLSearchParams({ ...params, limit: '100', order: 'asc', ...(after ? { after } : {}) })
      const page: Record<string, unknown> = yield* request('GET', `${path}?${query}`)
      const cursor: unknown = isRecord(page.list_metadata) ? page.list_metadata.after : undefined
      const data: unknown = page.data
      if (!Array.isArray(data) || !data.every(isRecord) || !isNextCursor(cursor, seen, data.length)) {
        return yield* incompleteAnswer(path)
      }
      records.push(...data)
      if (cursor) seen.add(cursor)
      after = cursor
    } while (after)
    return records
  })

  const getUser = Effect.fn('Workos.getUser')(function* (id: string) {
    const path = `/user_management/users/${encodeURIComponent(id)}`
    const user = readUser(yield* request('GET', path))
    return user.id === id ? user : yield* incompleteAnswer(path)
  })

  const getOrganization = Effect.fn('Workos.getOrganization')(function* (id: string) {
    const path = `/organizations/${encodeURIComponent(id)}`
    const doc = yield* request('GET', path)
    if (doc.id !== id) return yield* incompleteAnswer(path)
    return { name: Predicate.isString(doc.name) ? doc.name.trim() : '', updated_at: readText(doc.updated_at) }
  })

  const listOrganizationUsers = Effect.fn('Workos.listOrganizationUsers')(function* (organizationWorkosId: string) {
    const path = '/user_management/users'
    const found = (yield* list(path, { organization_id: organizationWorkosId })).map(readUser)
    return found.every((user) => user.id) ? found : yield* incompleteAnswer(path)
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

  const listOrganizationMemberships = Effect.fn('Workos.listOrganizationMemberships')(function* (
    organizationWorkosId: string,
  ) {
    const path = '/user_management/organization_memberships'
    const rows = yield* list(path, {
      organization_id: organizationWorkosId,
      statuses: 'active,inactive,pending',
    })
    const memberships = rows
      .filter((item) => item.organization_id === undefined || item.organization_id === organizationWorkosId)
      .map((item) => ({
        id: readText(item.id) ?? '',
        user_id: readText(item.user_id) ?? '',
        role_slug: (isRecord(item.role) ? readText(item.role.slug) : null) ?? readText(item.role_slug),
        status: readText(item.status) ?? 'active',
        updated_at: readText(item.updated_at),
      }))
    return memberships.every((item) => item.id && item.user_id) ? memberships : yield* incompleteAnswer(path)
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

  return {
    getUser,
    getOrganization,
    listOrganizationUsers,
    listRoles,
    listInvitations,
    listOrganizationMemberships,
    createInvitation,
    revokeInvitation,
    updateMembershipRole,
    deleteMembership,
  }
}
