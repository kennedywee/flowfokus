import { afterEach, describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { Schemas } from '@flowfokus/api'
import { createApp } from '../app.ts'
import type { EnvBindings } from '../env.ts'
import { ORGANIZATION_HEADER } from '../http/organization.ts'
import { createTestD1, type TestD1 } from '../test/d1.ts'

const SEED_SQL = readFileSync(resolve(import.meta.dirname, '../../seeds/local.sql'), 'utf8')
const NOW = new Date('2026-12-14T04:00:00.000Z')
const CLIENT_ID = 'client_test_workos'
const ISSUER = `https://workos.test/user_management/${CLIENT_ID}`
const JWKS_URL = `https://workos.test/sso/jwks/${CLIENT_ID}`
const WORKOS_API_BASE = 'https://workos-api.test'
const DEMO_TOKEN = 'flowfokus-test-demo-token-123456'
const LOCATION_ID = '00000000-0000-4000-8000-000000000003'

function toBase64Url(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

async function createRsaSigner(kid: string) {
  const pair = (await crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify'],
  )) as CryptoKeyPair
  const publicJwk = (await crypto.subtle.exportKey('jwk', pair.publicKey)) as Record<string, unknown>
  const jwks = { keys: [{ kty: 'RSA', kid, alg: 'RS256', n: publicJwk.n, e: publicJwk.e }] }

  async function sign(claims: Record<string, unknown>): Promise<string> {
    const header = toBase64Url(new TextEncoder().encode(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid })))
    const nowSec = Math.floor(NOW.getTime() / 1000)
    const body = toBase64Url(
      new TextEncoder().encode(
        JSON.stringify({
          iss: ISSUER,
          aud: CLIENT_ID,
          sid: 'session_test_1',
          iat: nowSec - 10,
          exp: nowSec + 3600,
          ...claims,
        }),
      ),
    )
    const sig = new Uint8Array(
      await crypto.subtle.sign('RSASSA-PKCS1-v1_5', pair.privateKey, new TextEncoder().encode(`${header}.${body}`)),
    )
    return `${header}.${body}.${toBase64Url(sig)}`
  }

  return { jwks, sign }
}

describe('member area, JWT auth, permissions, and staff team flows', () => {
  const dbs: TestD1[] = []
  const originalFetch = globalThis.fetch

  function setup(overrides: Partial<EnvBindings> = {}) {
    const testDb = createTestD1()
    dbs.push(testDb)
    testDb.sqlite.exec(SEED_SQL)
    const app = createApp({ now: () => NOW })
    const env: EnvBindings = {
      DB: testDb.d1,
      FLOWFOKUS_ENV: 'test',
      FLOWFOKUS_DEMO_MODE: 'true',
      FLOWFOKUS_DEMO_TOKEN: DEMO_TOKEN,
      FLOWFOKUS_TEST_PAYMENTS: 'true',
      WORKER_SECRET: 'test-worker-secret-123456',
      WORKOS_CLIENT_ID: CLIENT_ID,
      WORKOS_ISSUER: ISSUER,
      WORKOS_JWKS_URL: JWKS_URL,
      WORKOS_API_KEY: 'sk_test_mock',
      WORKOS_API_BASE_URL: WORKOS_API_BASE,
      ...overrides,
    }
    return { testDb, app, env }
  }

  afterEach(() => {
    globalThis.fetch = originalFetch
    while (dbs.length > 0) {
      dbs.pop()?.close()
    }
  })

  it('runs member link, bookings, cancel, and test-payment checkout end to end', async () => {
    const { app, env, testDb } = setup()
    const signer = await createRsaSigner('kid-member-flow')

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
      if (url === JWKS_URL) {
        return new Response(JSON.stringify(signer.jwks), { status: 200 })
      }
      if (url === `${WORKOS_API_BASE}/user_management/users/user_member_1`) {
        return new Response(
          JSON.stringify({ id: 'user_member_1', email: 'maya@example.test', first_name: 'Maya', last_name: 'Tan' }),
          { status: 200 },
        )
      }
      return new Response('not found', { status: 404 })
    }) as typeof fetch

    const staffHdr = {
      Authorization: `Bearer ${DEMO_TOKEN}`,
      [ORGANIZATION_HEADER]: 'chainsaw',
      'Content-Type': 'application/json',
    }

    const createdMemberRes = await app.request(
      '/staff/members',
      { method: 'POST', headers: staffHdr, body: JSON.stringify({ name: 'Maya Tan', email: 'maya@example.test' }) },
      env,
    )
    expect(createdMemberRes.status).toBe(201)
    const memberId = ((await createdMemberRes.json()) as { data: Schemas['Member'] }).data.id

    const linkCodeRes = await app.request(
      `/staff/members/${memberId}/link`,
      { method: 'POST', headers: staffHdr, body: JSON.stringify({}) },
      env,
    )
    expect(linkCodeRes.status).toBe(201)
    const linkCode = ((await linkCodeRes.json()) as { data: { code: string } }).data.code

    const demoBlocked = await app.request('/member/profile', { headers: staffHdr }, env)
    expect(demoBlocked.status).toBe(403)

    const memberJwt = await signer.sign({ sub: 'user_member_1', permissions: [] })
    const memberHdr = {
      Authorization: `Bearer ${memberJwt}`,
      [ORGANIZATION_HEADER]: 'chainsaw',
      'Content-Type': 'application/json',
    }

    const beforeLink = await app.request('/member/profile', { headers: memberHdr }, env)
    expect(beforeLink.status).toBe(403)
    expect(((await beforeLink.json()) as { error: { code: string } }).error.code).toBe('member_not_linked')

    const linkRes = await app.request(
      '/member/link',
      { method: 'POST', headers: memberHdr, body: JSON.stringify({ code: linkCode }) },
      env,
    )
    expect(linkRes.status).toBe(201)

    const reuseLink = await app.request(
      '/member/link',
      { method: 'POST', headers: memberHdr, body: JSON.stringify({ code: linkCode }) },
      env,
    )
    expect(reuseLink.status).toBe(422)

    const profileRes = await app.request('/member/profile', { headers: memberHdr }, env)
    expect(profileRes.status).toBe(200)
    expect(((await profileRes.json()) as { data: Schemas['Member'] }).data.id).toBe(memberId)

    const progRes = await app.request(
      '/staff/programs',
      {
        method: 'POST',
        headers: { ...staffHdr, 'Idempotency-Key': 'member-prog-1' },
        body: JSON.stringify({
          name: 'Open Sparring',
          kind: 'group_class',
          location_id: LOCATION_ID,
          capacity: 4,
          duration_minutes: 60,
        }),
      },
      env,
    )
    const program = ((await progRes.json()) as { data: Schemas['ProgramDetail'] }).data

    const ticketRes = await app.request(
      `/staff/programs/${program.id}/tickets`,
      {
        method: 'POST',
        headers: { ...staffHdr, 'Idempotency-Key': 'member-ticket-1' },
        body: JSON.stringify({ label: 'Drop-in', amount_minor: 4000 }),
      },
      env,
    )
    expect(ticketRes.status).toBe(201)
    const ticketPriceId = ((await ticketRes.json()) as { data: Schemas['ProgramDetail'] }).data.ticket!.prices[0]!.id

    await app.request(
      `/staff/programs/${program.id}`,
      { method: 'PATCH', headers: staffHdr, body: JSON.stringify({ published: true }) },
      env,
    )
    const occRes = await app.request(
      `/staff/programs/${program.id}/occurrences`,
      { method: 'POST', headers: staffHdr, body: JSON.stringify({ date: '2026-12-18', time: '10:00', weeks: 1 }) },
      env,
    )
    const occId = ((await occRes.json()) as { data: Schemas['ProgramDetail'] }).data.occurrences[0]!.id

    const checkoutRes = await app.request(
      '/member/checkouts',
      {
        method: 'POST',
        headers: { ...memberHdr, 'Idempotency-Key': 'member-co-1' },
        body: JSON.stringify({
          price_id: ticketPriceId,
          occurrence_id: occId,
          quantity: 2,
          attendees: [{ self: true }, { guest_name: 'Alex Guest', guest_email: 'alex@example.test' }],
        }),
      },
      env,
    )
    expect(checkoutRes.status).toBe(201)
    const checkout = ((await checkoutRes.json()) as { data: Schemas['Checkout'] }).data
    expect(checkout.status).toBe('open')
    expect(checkout.amount_minor).toBe(8000)

    const cancelCo = await app.request(
      `/member/checkouts/${checkout.id}/cancel`,
      { method: 'POST', headers: memberHdr, body: JSON.stringify({}) },
      env,
    )
    expect(cancelCo.status).toBe(200)
    expect(((await cancelCo.json()) as { data: Schemas['Checkout'] }).data.status).toBe('cancelled')

    const checkout2Res = await app.request(
      '/member/checkouts',
      {
        method: 'POST',
        headers: { ...memberHdr, 'Idempotency-Key': 'member-co-2' },
        body: JSON.stringify({ price_id: ticketPriceId, occurrence_id: occId, quantity: 1 }),
      },
      env,
    )
    const checkout2 = ((await checkout2Res.json()) as { data: Schemas['Checkout'] }).data

    const payCo = await app.request(
      `/member/checkouts/${checkout2.id}/test_payment`,
      { method: 'POST', headers: memberHdr, body: JSON.stringify({}) },
      env,
    )
    expect(payCo.status).toBe(200)
    const paidCheckout = ((await payCo.json()) as { data: Schemas['Checkout'] }).data
    expect(paidCheckout.status).toBe('paid')

    const memberBookings = await app.request('/member/bookings', { headers: memberHdr }, env)
    expect(memberBookings.status).toBe(200)
    expect(((await memberBookings.json()) as { data: Schemas['MemberBooking'][] }).data).toHaveLength(1)

    const lateRes = await app.request(
      '/member/checkouts',
      {
        method: 'POST',
        headers: { ...memberHdr, 'Idempotency-Key': 'member-co-late' },
        body: JSON.stringify({
          price_id: ticketPriceId,
          occurrence_id: occId,
          quantity: 1,
          attendees: [{ guest_name: 'Late Guest', guest_email: 'late@example.test' }],
        }),
      },
      env,
    )
    expect(lateRes.status).toBe(201)
    const lateCheckout = ((await lateRes.json()) as { data: Schemas['Checkout'] }).data
    testDb.sqlite.exec(
      `UPDATE occurrences SET starts_at = '2026-12-14T02:00:00.000Z', ends_at = '2026-12-14T03:00:00.000Z' WHERE id = '${occId}'`,
    )
    const countSales = () => (testDb.sqlite.query('SELECT count(*) AS n FROM sales').get() as { n: number }).n
    const salesBefore = countSales()
    const latePay = await app.request(
      `/member/checkouts/${lateCheckout.id}/test_payment`,
      { method: 'POST', headers: memberHdr, body: JSON.stringify({}) },
      env,
    )
    expect(latePay.status).toBe(422)
    expect(((await latePay.json()) as { error: { code: string } }).error.code).toBe('occurrence_unavailable')
    expect(countSales()).toBe(salesBefore)
  })

  it('does not bring back a removed staff membership from a still-valid token', async () => {
    const { app, env, testDb } = setup()
    const signer = await createRsaSigner('kid-removed-staff')
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
      if (url === JWKS_URL) return new Response(JSON.stringify(signer.jwks), { status: 200 })
      return new Response('not found', { status: 404 })
    }) as typeof fetch

    testDb.sqlite.exec(
      `UPDATE organization_memberships SET workos_deleted_at = '2026-12-14T03:00:00.000Z' WHERE id = '00000000-0000-4000-8000-000000000005'`,
    )
    const jwt = await signer.sign({
      sub: 'user_kennedy',
      org_id: 'org_chainsaw',
      role: 'owner',
      permissions: ['members:read'],
    })
    await app.request('/staff/members', { headers: { Authorization: `Bearer ${jwt}`, [ORGANIZATION_HEADER]: 'chainsaw' } }, env)

    const live = testDb.sqlite
      .query(
        `SELECT count(*) AS n FROM organization_memberships WHERE user_id = '00000000-0000-4000-8000-000000000004' AND organization_id = '00000000-0000-4000-8000-000000000001' AND workos_deleted_at IS NULL`,
      )
      .get() as { n: number }
    expect(live.n).toBe(0)
  })

  it('enforces staff permissions and team role-grant / self-edit guards', async () => {
    const { app, env, testDb } = setup()
    const signer = await createRsaSigner('kid-team-flow')

    testDb.sqlite.exec(`
      INSERT INTO users (id, workos_id, email, first_name, last_name, created_at, updated_at)
      VALUES ('00000000-0000-4000-8000-000000000091', 'user_coach', 'coach@chainsaw.test', 'Coach', 'Lin', '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z');
      INSERT INTO organization_memberships (id, organization_id, user_id, workos_id, role, status, created_at, updated_at)
      VALUES ('00000000-0000-4000-8000-000000000092', '00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000091', 'om_coach_1', 'coach', 'active', '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z');
      INSERT INTO users (id, workos_id, email, first_name, last_name, created_at, updated_at)
      VALUES ('00000000-0000-4000-8000-000000000093', 'user_owner_2', 'owner2@chainsaw.test', 'Second', 'Owner', '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z');
      INSERT INTO organization_memberships (id, organization_id, user_id, workos_id, role, status, created_at, updated_at)
      VALUES ('00000000-0000-4000-8000-000000000094', '00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000093', 'om_owner_2', 'owner', 'active', '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z');
    `)

    const roles = [
      { slug: 'owner', name: 'Owner', permissions: ['members:read', 'staff:manage', 'settings:manage'] },
      { slug: 'coach', name: 'Coach', permissions: ['members:read'] },
    ]
    const invitations: Record<string, unknown>[] = []

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
      const method = init?.method ?? 'GET'
      if (url === JWKS_URL) return new Response(JSON.stringify(signer.jwks), { status: 200 })
      if (url === `${WORKOS_API_BASE}/authorization/roles`) {
        return new Response(JSON.stringify({ data: roles }), { status: 200 })
      }
      if (url.includes('/authorization/organizations/')) {
        return new Response(JSON.stringify({ data: [] }), { status: 200 })
      }
      if (url.startsWith(`${WORKOS_API_BASE}/user_management/invitations?`)) {
        return new Response(JSON.stringify({ data: invitations }), { status: 200 })
      }
      if (url.startsWith(`${WORKOS_API_BASE}/user_management/organization_memberships?`)) {
        return new Response(
          JSON.stringify({
            data: [{ id: 'om_coach_1', user_id: 'user_coach', role: { slug: 'coach' }, status: 'active' }],
          }),
          { status: 200 },
        )
      }
      if (url === `${WORKOS_API_BASE}/user_management/invitations` && method === 'POST') {
        const body = JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as {
          email: string
          role_slug: string
        }
        const inv = { id: 'invitation_01TEST', email: body.email, role_slug: body.role_slug, state: 'pending' }
        invitations.push(inv)
        return new Response(JSON.stringify(inv), { status: 201 })
      }
      if (url.endsWith('/revoke') && method === 'POST') {
        invitations.length = 0
        return new Response(JSON.stringify({}), { status: 200 })
      }
      if (url.includes('/organization_memberships/om_coach_1') && (method === 'PUT' || method === 'DELETE')) {
        return new Response(JSON.stringify({}), { status: 200 })
      }
      return new Response('not found', { status: 404 })
    }) as typeof fetch

    const limitedJwt = await signer.sign({
      sub: 'user_kennedy',
      org_id: 'org_chainsaw',
      role: 'manager',
      permissions: ['members:read', 'staff:manage'],
    })
    const headers = {
      Authorization: `Bearer ${limitedJwt}`,
      [ORGANIZATION_HEADER]: 'chainsaw',
      'Content-Type': 'application/json',
    }

    const deniedCreate = await app.request(
      '/staff/members',
      { method: 'POST', headers, body: JSON.stringify({ name: 'Blocked', email: 'blocked@example.test' }) },
      env,
    )
    expect(deniedCreate.status).toBe(403)

    const escalate = await app.request(
      '/staff/team/invitations',
      { method: 'POST', headers, body: JSON.stringify({ email: 'new@chainsaw.test', role: 'owner' }) },
      env,
    )
    expect(escalate.status).toBe(422)
    expect(((await escalate.json()) as { error: { code: string } }).error.code).toBe('staff_change_refused')

    const selfEdit = await app.request(
      '/staff/team/members/00000000-0000-4000-8000-000000000005',
      { method: 'PATCH', headers, body: JSON.stringify({ role: 'coach' }) },
      env,
    )
    expect(selfEdit.status).toBe(422)

    const inviteOk = await app.request(
      '/staff/team/invitations',
      { method: 'POST', headers, body: JSON.stringify({ email: 'new@chainsaw.test', role: 'coach' }) },
      env,
    )
    expect(inviteOk.status).toBe(201)
    expect(((await inviteOk.json()) as { data: Schemas['Team'] }).data.invitations).toHaveLength(1)

    const revokeForeign = await app.request(
      '/staff/team/invitations/invitation_OTHERGYM/revoke',
      { method: 'POST', headers, body: JSON.stringify({}) },
      env,
    )
    expect(revokeForeign.status).toBe(404)
    expect(invitations).toHaveLength(1)

    const demoteOwner = await app.request(
      '/staff/team/members/00000000-0000-4000-8000-000000000094',
      { method: 'PATCH', headers, body: JSON.stringify({ role: 'coach' }) },
      env,
    )
    expect(demoteOwner.status).toBe(422)
    expect(((await demoteOwner.json()) as { error: { code: string } }).error.code).toBe('staff_change_refused')

    const removeOwner = await app.request(
      '/staff/team/members/00000000-0000-4000-8000-000000000094',
      { method: 'DELETE', headers },
      env,
    )
    expect(removeOwner.status).toBe(422)

    const revokeOk = await app.request(
      '/staff/team/invitations/invitation_01TEST/revoke',
      { method: 'POST', headers, body: JSON.stringify({}) },
      env,
    )
    expect(revokeOk.status).toBe(200)
    expect(((await revokeOk.json()) as { data: Schemas['Team'] }).data.invitations).toHaveLength(0)

    const deleteCoach = await app.request(
      '/staff/team/members/00000000-0000-4000-8000-000000000092',
      { method: 'DELETE', headers },
      env,
    )
    expect(deleteCoach.status).toBe(200)
  })
})
