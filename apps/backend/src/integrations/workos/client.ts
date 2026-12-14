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
  first_name?: string | null
  last_name?: string | null
  updated_at?: string | null
}

export interface WorkosOrganizationMembership {
  id: string
  user_id: string
  role_slug: string | null
  status: string
}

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

  const listOrganizationMemberships = Effect.fn('Workos.listOrganizationMemberships')(function* (
    organizationWorkosId: string,
  ) {
    const doc = yield* request(
      'GET',
      `/user_management/organization_memberships?organization_id=${encodeURIComponent(organizationWorkosId)}&limit=100`,
    )
    const rows: unknown[] = Array.isArray(doc.data) ? doc.data : []
    return rows
      .filter((item): item is Record<string, unknown> => Predicate.isObject(item))
      .map((item) => {
        const roleObj = Predicate.isObject(item.role) ? (item.role as Record<string, unknown>) : null
        return {
          id: Predicate.isString(item.id) ? item.id : '',
          user_id: Predicate.isString(item.user_id) ? item.user_id : '',
          role_slug:
            (roleObj && Predicate.isString(roleObj.slug) ? roleObj.slug : null) ??
            (Predicate.isString(item.role_slug) ? item.role_slug : null),
          status: Predicate.isString(item.status) ? item.status : 'active',
        }
      })
      .filter((item) => item.id !== '' && item.user_id !== '')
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
    listRoles,
    listInvitations,
    listOrganizationMemberships,
    createInvitation,
    revokeInvitation,
    updateMembershipRole,
    deleteMembership,
  }
}
