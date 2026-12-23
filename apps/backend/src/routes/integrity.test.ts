import { afterEach, describe, expect, it } from 'bun:test'
import type { Schemas } from '@flowfokus/api'
import type { createApp } from '../app.ts'
import type { EnvBindings, RateLimitBinding } from '../env.ts'
import { ORGANIZATION_HEADER } from '../gateway/claims.ts'
import { signWorkosWebhook } from '../integrations/workos.ts'
import { closeTestPlatforms, createTestPlatform } from '../test/platform.ts'

const NOW = new Date('2026-12-14T04:00:00.000Z')
const DEMO_TOKEN = 'flowfokus-test-demo-token-123456'
const WEBHOOK_SECRET = 'whsec_test_secret_123456'
const WORKER_SECRET = 'test-worker-secret-0123456789abcdef'
const WORKOS_API_BASE = 'https://workos-api.test'
const OCCURRENCE_ID = '00000000-0000-4000-8000-000000000008'
const MEMBER_ID = '00000000-0000-4000-8000-000000000041'
const LOCATION_ID = '00000000-0000-4000-8000-000000000003'
const MEMBERSHIP_PRICE_ID = '00000000-0000-4000-8000-000000000012'
const KENNEDY_ID = '00000000-0000-4000-8000-000000000004'

const staffHeaders = (extra: Record<string, string> = {}) => ({
  Authorization: `Bearer ${DEMO_TOKEN}`,
  [ORGANIZATION_HEADER]: 'chainsaw',
  'Content-Type': 'application/json',
  ...extra,
})

describe('integrity guards, WorkOS event ordering, and rate limits', () => {
  const originalFetch = globalThis.fetch

  function setup(overrides: Partial<EnvBindings> = {}) {
    return createTestPlatform({
      now: () => NOW,
      env: {
        FLOWFOKUS_DEMO_MODE: 'true',
        FLOWFOKUS_DEMO_TOKEN: DEMO_TOKEN,
        WORKOS_WEBHOOK_SECRET: WEBHOOK_SECRET,
        WORKOS_API_KEY: 'sk_test_mock',
        WORKOS_API_BASE_URL: WORKOS_API_BASE,
        WORKER_SECRET,
        ...overrides,
      },
    })
  }

  afterEach(() => {
    globalThis.fetch = originalFetch
    closeTestPlatforms()
  })

  async function sendEvent(
    app: ReturnType<typeof createApp>,
    env: EnvBindings,
    event: { id: string; event: string; created_at: string; data: Record<string, unknown> },
  ) {
    const body = JSON.stringify(event)
    const signature = await signWorkosWebhook(body, WEBHOOK_SECRET, NOW)
    return app.request(
      '/webhooks/workos',
      { method: 'POST', headers: { 'Content-Type': 'application/json', 'WorkOS-Signature': signature }, body },
      env,
    )
  }

  it('cancels future bookings and revokes live entitlements even after a partial revoke', async () => {
    const { app, env, gym } = setup()
    const saleRes = await app.request(
      '/staff/sales',
      {
        method: 'POST',
        headers: staffHeaders({ 'Idempotency-Key': 'revoke-sale' }),
        body: JSON.stringify({ member_id: MEMBER_ID, location_id: LOCATION_ID, price_id: MEMBERSHIP_PRICE_ID }),
      },
      env,
    )
    const sale = ((await saleRes.json()) as { data: Schemas['Sale'] }).data
    await app.request(
      `/staff/sales/${sale.id}/payments`,
      {
        method: 'POST',
        headers: staffHeaders({ 'Idempotency-Key': 'revoke-pay' }),
        body: JSON.stringify({ amount_minor: sale.total_minor, method: 'cash' }),
      },
      env,
    )
    const fulfillRes = await app.request(
      `/staff/sales/${sale.id}/fulfill`,
      { method: 'POST', headers: staffHeaders(), body: JSON.stringify({}) },
      env,
    )
    expect(fulfillRes.status).toBe(201)

    const entitlement = gym
      .query(`SELECT id FROM entitlements WHERE member_id = ? AND revoked_at IS NULL LIMIT 1`)
      .get(MEMBER_ID) as { id: string }
    const bookRes = await app.request(
      '/staff/bookings',
      {
        method: 'POST',
        headers: staffHeaders(),
        body: JSON.stringify({ member_id: MEMBER_ID, occurrence_id: OCCURRENCE_ID, entitlement_id: entitlement.id }),
      },
      env,
    )
    expect(bookRes.status).toBe(201)

    gym.exec(`
      UPDATE fulfillments SET revoked_at = '2026-12-14T04:00:00.000Z', revoked_by_user_id = '${KENNEDY_ID}', revoke_reason = 'Partial'
    `)
    const revokeRes = await app.request(
      `/staff/sales/${sale.id}/revoke`,
      { method: 'POST', headers: staffHeaders(), body: JSON.stringify({ reason: 'Chargeback' }) },
      env,
    )
    expect(revokeRes.status).toBe(200)

    const liveEntitlements = gym
      .query(`SELECT count(*) AS n FROM entitlements WHERE member_id = ? AND revoked_at IS NULL`)
      .get(MEMBER_ID) as { n: number }
    expect(liveEntitlements.n).toBe(0)
    const liveBookings = gym
      .query(`SELECT count(*) AS n FROM bookings WHERE entitlement_id = ? AND cancelled_at IS NULL`)
      .get(entitlement.id) as { n: number }
    expect(liveBookings.n).toBe(0)
  })

  it('answers 500 on a failed WorkOS event and processes it again on redelivery', async () => {
    const { app, env, directory } = setup()
    let workosUp = false
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
      if (url === `${WORKOS_API_BASE}/user_management/users/user_new_coach`) {
        return workosUp
          ? new Response(JSON.stringify({ id: 'user_new_coach', email: 'coach@example.test' }), { status: 200 })
          : new Response('unavailable', { status: 503 })
      }
      return new Response('not found', { status: 404 })
    }) as typeof fetch

    const event = {
      id: 'event_retry_1',
      event: 'organization_membership.created',
      created_at: '2026-12-14T03:59:00.000Z',
      data: {
        id: 'om_new_coach',
        organization_id: 'org_chainsaw',
        user_id: 'user_new_coach',
        role: { slug: 'receptionist' },
        status: 'active',
      },
    }
    const failed = await sendEvent(app, env, event)
    expect(failed.status).toBe(500)

    workosUp = true
    const retried = await sendEvent(app, env, event)
    expect(retried.status).toBe(200)
    expect(((await retried.json()) as { data: { status: string; duplicate: boolean } }).data).toMatchObject({
      status: 'processed',
      duplicate: false,
    })
    const row = directory
      .query(`SELECT attempts FROM workos_events WHERE workos_id = 'event_retry_1'`)
      .get() as { attempts: number }
    expect(row.attempts).toBe(2)
    const membership = directory
      .query(`SELECT role FROM organization_memberships WHERE workos_id = 'om_new_coach'`)
      .get() as { role: string } | null
    expect(membership?.role).toBe('receptionist')
  })

  it('ignores WorkOS events older than the stored record and events for deleted records', async () => {
    const { app, env, directory } = setup()
    const newer = await sendEvent(app, env, {
      id: 'event_user_newer',
      event: 'user.updated',
      created_at: '2026-12-14T03:59:00.000Z',
      data: { id: 'user_kennedy', email: 'kennedy@flowfokus.com', first_name: 'Newer' },
    })
    expect(newer.status).toBe(200)
    const older = await sendEvent(app, env, {
      id: 'event_user_older',
      event: 'user.updated',
      created_at: '2026-12-14T03:58:00.000Z',
      data: { id: 'user_kennedy', email: 'kennedy@flowfokus.com', first_name: 'Older' },
    })
    expect(((await older.json()) as { data: { status: string } }).data.status).toBe('ignored')
    const name = directory.query(`SELECT first_name FROM users WHERE workos_id = 'user_kennedy'`).get() as {
      first_name: string
    }
    expect(name.first_name).toBe('Newer')

    const membership = { id: 'om_gone', organization_id: 'org_chainsaw', user_id: 'user_kennedy', status: 'active' }
    await sendEvent(app, env, {
      id: 'event_om_deleted',
      event: 'organization_membership.deleted',
      created_at: '2026-12-14T03:59:00.000Z',
      data: membership,
    })
    const lateCreate = await sendEvent(app, env, {
      id: 'event_om_late_create',
      event: 'organization_membership.created',
      created_at: '2026-12-14T03:58:00.000Z',
      data: { ...membership, role: { slug: 'owner' } },
    })
    expect(((await lateCreate.json()) as { data: { status: string } }).data.status).toBe('ignored')
    const revived = directory
      .query(`SELECT count(*) AS n FROM organization_memberships WHERE workos_id = 'om_gone' AND workos_deleted_at IS NULL`)
      .get() as { n: number }
    expect(revived.n).toBe(0)
  })

  it('keeps the first record when two events with one version disagree', async () => {
    const { app, env, directory } = setup()
    const send = async (id: string, firstName: string, createdAt: string) => {
      const response = await sendEvent(app, env, {
        id,
        event: 'user.updated',
        created_at: createdAt,
        data: { id: 'user_kennedy', first_name: firstName, updated_at: '2026-12-14T03:00:00.000Z' },
      })
      return ((await response.json()) as { data: { status: string } }).data.status
    }
    expect(await send('event_one', 'First', '2026-12-14T03:00:01.000Z')).toBe('processed')
    expect(await send('event_two', 'First', '2026-12-14T03:00:02.000Z')).toBe('processed')
    expect(await send('event_three', 'Second', '2026-12-14T03:00:03.000Z')).toBe('ignored')
    expect(directory.query("SELECT first_name AS name FROM users WHERE workos_id = 'user_kennedy'").get()).toEqual({
      name: 'First',
    })
  })

  it('processes one of several deliveries of the same event', async () => {
    const { app, env, directory } = setup()
    const event = {
      id: 'event_twice',
      event: 'user.created',
      created_at: '2026-12-14T03:59:00.000Z',
      data: { id: 'user_twice', email: 'twice@example.test' },
    }
    const responses = await Promise.all([1, 2, 3].map(() => sendEvent(app, env, event)))
    expect(responses.map(({ status }) => status)).toEqual([200, 200, 200])
    const bodies = await Promise.all(responses.map((response) => response.json() as Promise<{ data: { duplicate: boolean } }>))
    expect(bodies.filter(({ data }) => !data.duplicate)).toHaveLength(1)
    expect(directory.query("SELECT attempts FROM workos_events WHERE workos_id = 'event_twice'").all()).toEqual([
      { attempts: 1 },
    ])
  })

  it('ends the staff memberships of a deleted organization', async () => {
    const { app, env, directory } = setup()
    const live = () =>
      directory
        .query(
          `SELECT count(*) AS n FROM organization_memberships m JOIN organizations o ON o.id = m.organization_id
           WHERE o.workos_id = 'org_chainsaw' AND m.workos_deleted_at IS NULL`,
        )
        .get() as { n: number }
    expect(live().n).toBeGreaterThan(0)
    const deleted = await sendEvent(app, env, {
      id: 'event_org_deleted',
      event: 'organization.deleted',
      created_at: '2026-12-14T03:59:00.000Z',
      data: { id: 'org_chainsaw' },
    })
    expect(deleted.status).toBe(200)
    expect(live().n).toBe(0)

    await sendEvent(app, env, {
      id: 'event_om_after_org_delete',
      event: 'organization_membership.created',
      created_at: '2026-12-14T03:59:30.000Z',
      data: { id: 'om_late', organization_id: 'org_chainsaw', user_id: 'user_kennedy', status: 'active' },
    })
    expect(live().n).toBe(0)
  })

  it('ends the staff memberships of a deleted user and adds none later', async () => {
    const { app, env, directory } = setup()
    const live = () =>
      directory
        .query(
          `SELECT count(*) AS n FROM organization_memberships m JOIN users u ON u.id = m.user_id
           WHERE u.workos_id = 'user_kennedy' AND m.workos_deleted_at IS NULL`,
        )
        .get()
    expect(live()).toEqual({ n: 1 })
    await sendEvent(app, env, {
      id: 'event_user_deleted',
      event: 'user.deleted',
      created_at: '2026-12-14T03:59:00.000Z',
      data: { id: 'user_kennedy' },
    })
    expect(live()).toEqual({ n: 0 })
    await sendEvent(app, env, {
      id: 'event_om_after_user_delete',
      event: 'organization_membership.created',
      created_at: '2026-12-14T03:59:30.000Z',
      data: { id: 'om_late', organization_id: 'org_chainsaw', user_id: 'user_kennedy', status: 'active' },
    })
    expect(live()).toEqual({ n: 0 })
  })

  it('remembers a deleted membership that it never saw', async () => {
    const { app, env, directory } = setup()
    directory.exec("DELETE FROM organization_memberships")
    await sendEvent(app, env, {
      id: 'event_unseen_deleted',
      event: 'organization_membership.deleted',
      created_at: '2026-12-14T03:59:00.000Z',
      data: { id: 'om_unseen', organization_id: 'org_chainsaw', user_id: 'user_kennedy' },
    })
    expect(directory.query('SELECT workos_id, workos_deleted_at FROM organization_memberships').all()).toEqual([
      { workos_id: 'om_unseen', workos_deleted_at: '2026-12-14T03:59:00.000Z' },
    ])
  })

  it('lets one of several retries claim a failed event', async () => {
    const { app, env, directory } = setup()
    const event = {
      id: 'event_claimed_once',
      event: 'user.created',
      created_at: '2026-12-14T03:59:00.000Z',
      data: { id: 'user_claimed', email: 'claimed@example.test' },
    }
    await sendEvent(app, env, event)
    directory.exec("UPDATE workos_events SET status = 'failed' WHERE workos_id = 'event_claimed_once'")
    const responses = await Promise.all([1, 2, 3].map(() => sendEvent(app, env, event)))
    const bodies = await Promise.all(responses.map((response) => response.json() as Promise<{ data: { duplicate: boolean } }>))
    expect(bodies.filter(({ data }) => !data.duplicate)).toHaveLength(1)
    expect(directory.query("SELECT attempts FROM workos_events WHERE workos_id = 'event_claimed_once'").all()).toEqual([
      { attempts: 2 },
    ])
  })

  it('rate limits public requests by the client IP that a trusted Worker forwards', async () => {
    const keys: string[] = []
    const limiter: RateLimitBinding = {
      limit: ({ key }) => {
        keys.push(key)
        return Promise.resolve({ success: keys.length <= 2 })
      },
    }
    const { app, env } = setup({ PUBLIC_RATE_LIMIT: limiter })
    const headers = { [ORGANIZATION_HEADER]: 'chainsaw', 'CF-Connecting-IP': '198.51.100.1' }

    const trusted = await app.request(
      '/public/organization',
      { headers: { ...headers, 'Flowfokus-Worker-Secret': WORKER_SECRET, 'Flowfokus-Client-IP': '203.0.113.7' } },
      env,
    )
    expect(trusted.status).toBe(200)
    const untrusted = await app.request(
      '/public/organization',
      { headers: { ...headers, 'Flowfokus-Worker-Secret': 'wrong', 'Flowfokus-Client-IP': '203.0.113.7' } },
      env,
    )
    expect(untrusted.status).toBe(200)
    expect(keys).toEqual(['PUBLIC_RATE_LIMIT:203.0.113.7', 'PUBLIC_RATE_LIMIT:198.51.100.1'])

    const limited = await app.request('/public/organization', { headers }, env)
    expect(limited.status).toBe(429)
    expect(((await limited.json()) as { error: { code: string } }).error.code).toBe('rate_limited')
  })
})
