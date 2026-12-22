import { afterEach, describe, expect, it } from 'bun:test'
import { ORGANIZATION_HEADER } from '../claims.ts'
import { CLIENT_ID, createRsaSigner, ISSUER, JWKS_URL } from '../../test/identity.ts'
import { CHAINSAW_ID, closeTestPlatforms, createTestPlatform } from '../../test/platform.ts'

const NOW = new Date('2026-12-14T04:00:00.000Z')
const BASE = 'https://workos-api.test'
const TARGET_ID = '00000000-0000-4000-8000-000000000092'
const OWNER = ['members:read', 'staff:manage']

const originalFetch = globalThis.fetch
afterEach(() => {
  globalThis.fetch = originalFetch
  closeTestPlatforms()
})

interface Staff {
  id: string
  user_id: string
  role: { slug: string }
  status: string
}
const staff = (id: string, role: string, status = 'active'): Staff => ({
  id: `om_${id}`,
  user_id: `user_${id}`,
  role: { slug: role },
  status,
})

async function setup(memberships: Staff[]) {
  const signer = await createRsaSigner('kid-team', NOW)
  const keyRequests: string[] = []
  const changes: string[] = []
  const answers: Record<string, unknown> = {
    '/authorization/roles': {
      data: [
        { slug: 'developer', permissions: [...OWNER, 'features:manage'] },
        { slug: 'owner', permissions: OWNER },
        { slug: 'coach', permissions: ['members:read'] },
      ],
    },
    '/user_management/invitations': { data: [] },
    '/user_management/organization_memberships': { data: memberships, list_metadata: { after: null } },
  }
  globalThis.fetch = ((input: string, init?: RequestInit) => {
    if (input === JWKS_URL) {
      keyRequests.push(input)
      return Promise.resolve(Response.json(signer.jwks))
    }
    const method = init?.method ?? 'GET'
    if (method !== 'GET') changes.push(method)
    const body = method === 'GET' ? answers[new URL(input).pathname] : {}
    return Promise.resolve(Response.json(body ?? {}, { status: body ? 200 : 404 }))
  }) as typeof fetch
  const { app, env, directory } = createTestPlatform({
    now: () => NOW,
    env: {
      WORKOS_CLIENT_ID: CLIENT_ID,
      WORKOS_ISSUER: ISSUER,
      WORKOS_JWKS_URL: JWKS_URL,
      WORKOS_API_KEY: 'sk_test_mock',
      WORKOS_API_BASE_URL: BASE,
    },
  })
  const at = NOW.toISOString()
  const userId = '00000000-0000-4000-8000-000000000091'
  directory
    .query('INSERT INTO users (id, workos_id, email, first_name, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(userId, 'user_mei', 'mei@example.test', 'Mei', at, at)
  directory
    .query(
      `INSERT INTO organization_memberships (id, organization_id, user_id, workos_id, role, status, created_at, updated_at)
       VALUES (?, ?, ?, 'om_mei', 'owner', 'active', ?, ?)`,
    )
    .run(TARGET_ID, CHAINSAW_ID, userId, at, at)

  const request = async (method: string, path: string, body?: object, claims: object = {}) => {
    const token = await signer.sign({
      sub: 'user_kennedy',
      org_id: 'org_chainsaw',
      role: 'owner',
      permissions: OWNER,
      ...claims,
    })
    const response = await app.request(
      path,
      {
        method,
        headers: { Authorization: `Bearer ${token}`, [ORGANIZATION_HEADER]: 'chainsaw', 'Content-Type': 'application/json' },
        body: body && JSON.stringify(body),
      },
      env,
    )
    const { error } = (await response.json()) as { error?: { message: string } }
    return { status: response.status, message: error?.message }
  }
  const target = `/staff/team/members/${TARGET_ID}`
  return {
    request,
    changes,
    keyRequests,
    directory,
    app,
    env,
    demote: () => request('PATCH', target, { role: 'coach' }),
    remove: () => request('DELETE', target),
  }
}

describe('team changes', () => {
  it('checks the role in WorkOS, not the older stored one', async () => {
    const { demote, remove, changes } = await setup([staff('kennedy', 'owner'), staff('mei', 'developer')])
    for (const { status, message } of [await demote(), await remove()]) {
      expect(status).toBe(422)
      expect(message).toContain('permissions you do not hold')
    }
    expect(changes).toEqual([])
  })

  it('keeps one active member who can manage staff', async () => {
    const { demote, remove, changes } = await setup([staff('kennedy', 'owner', 'inactive'), staff('mei', 'owner')])
    for (const { status, message } of [await demote(), await remove()]) {
      expect(status).toBe(422)
      expect(message).toBe('At least one active member must keep staff:manage.')
    }
    expect(changes).toEqual([])
  })

  it('changes and removes a teammate when another manager stays', async () => {
    const { demote, remove, changes } = await setup([staff('kennedy', 'owner'), staff('mei', 'owner')])
    expect((await demote()).status).toBe(200)
    expect((await remove()).status).toBe(200)
    expect(changes).toEqual(['PUT', 'DELETE'])
  })

  it('refuses a teammate whom WorkOS no longer lists', async () => {
    const { remove } = await setup([staff('kennedy', 'owner')])
    expect(await remove()).toMatchObject({ status: 422, message: expect.stringContaining('no longer has') })
  })
})

describe('access tokens', () => {
  it('asks for signing keys once while tokens name unknown keys', async () => {
    const { request, app, env, keyRequests } = await setup([staff('kennedy', 'owner')])
    expect((await request('GET', '/staff/members')).status).toBe(200)
    for (let n = 0; n < 5; n += 1) {
      const forger = await createRsaSigner(`kid-forged-${n}`, NOW)
      const token = await forger.sign({ sub: 'user_kennedy', org_id: 'org_chainsaw' })
      const headers = { Authorization: `Bearer ${token}`, [ORGANIZATION_HEADER]: 'chainsaw' }
      expect((await app.request('/staff/members', { headers }, env)).status).toBe(401)
    }
    expect(keyRequests).toHaveLength(1)
  })

  it('refuses a token made for another client', async () => {
    const { request } = await setup([staff('kennedy', 'owner')])
    expect((await request('GET', '/staff/members', undefined, { client_id: CLIENT_ID })).status).toBe(200)
    expect((await request('GET', '/staff/members', undefined, { client_id: 'client_other' })).status).toBe(401)
  })
})
