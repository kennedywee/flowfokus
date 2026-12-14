import { afterEach, describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { Schemas } from '@flowfokus/api'
import { createApp } from '../app.ts'
import type { EnvBindings } from '../env.ts'
import { ORGANIZATION_HEADER } from '../http/organization.ts'
import type { RateLimitBinding } from '../http/rate-limit.ts'
import { signWorkosWebhook } from '../integrations/workos.ts'
import { createTestD1, type TestD1 } from '../test/d1.ts'

const SEED_SQL = readFileSync(resolve(import.meta.dirname, '../../seeds/local.sql'), 'utf8')
const NOW = new Date('2026-12-14T04:00:00.000Z')
const DEMO_TOKEN = 'flowfokus-test-demo-token-123456'
const WEBHOOK_SECRET = 'whsec_test_secret_123456'
const WORKER_SECRET = 'test-worker-secret-0123456789abcdef'
const WORKOS_API_BASE = 'https://workos-api.test'
const ORG_ID = '00000000-0000-4000-8000-000000000001'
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
      WORKOS_WEBHOOK_SECRET: WEBHOOK_SECRET,
      WORKOS_API_KEY: 'sk_test_mock',
      WORKOS_API_BASE_URL: WORKOS_API_BASE,
      WORKER_SECRET,
      ...overrides,
    }
    return { testDb, app, env }
  }

  afterEach(() => {
    globalThis.fetch = originalFetch
    while (dbs.length > 0) dbs.pop()?.close()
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

  it('refuses a booking past capacity inside the database', () => {
    const { testDb } = setup()
    const db = testDb.sqlite
    db.exec('PRAGMA foreign_keys = OFF;')
    db.exec(`UPDATE occurrences SET capacity = 1 WHERE id = '${OCCURRENCE_ID}'`)
    const insertBooking = (id: string) =>
      db.exec(`
        INSERT INTO bookings (id, organization_id, guest_name, holder_member_id, occurrence_id, entitlement_id, confirmed_at, created_at, updated_at)
        VALUES ('${id}', '${ORG_ID}', 'Guest', '${MEMBER_ID}', '${OCCURRENCE_ID}', 'entitlement-placeholder',
          '2026-12-14T04:00:00.000Z', '2026-12-14T04:00:00.000Z', '2026-12-14T04:00:00.000Z')
      `)

    insertBooking('00000000-0000-4000-8000-0000000000b1')
    expect(() => insertBooking('00000000-0000-4000-8000-0000000000b2')).toThrow(/occurrence_full/)
  })

  it('refuses a refund past its payment and maps it to refund_exceeds_payment', async () => {
    const { app, env, testDb } = setup()
    const saleRes = await app.request(
      '/staff/sales',
      {
        method: 'POST',
        headers: staffHeaders({ 'Idempotency-Key': 'refund-guard-sale' }),
        body: JSON.stringify({ member_id: MEMBER_ID, location_id: LOCATION_ID, price_id: MEMBERSHIP_PRICE_ID }),
      },
      env,
    )
    const sale = ((await saleRes.json()) as { data: Schemas['Sale'] }).data
    const payRes = await app.request(
      `/staff/sales/${sale.id}/payments`,
      {
        method: 'POST',
        headers: staffHeaders({ 'Idempotency-Key': 'refund-guard-pay' }),
        body: JSON.stringify({ amount_minor: sale.total_minor, method: 'cash' }),
      },
      env,
    )
    expect(payRes.status).toBe(201)
    const payment = testDb.sqlite.query(`SELECT id, amount_minor FROM payments WHERE sale_id = ?`).get(sale.id) as {
      id: string
      amount_minor: number
    }

    expect(() =>
      testDb.sqlite.exec(`
        INSERT INTO refunds (id, organization_id, sale_id, payment_id, amount_minor, currency, reason, refunded_at, idempotency_key, request_fingerprint, created_at, updated_at)
        VALUES ('00000000-0000-4000-8000-0000000000c1', '${ORG_ID}', '${sale.id}', '${payment.id}', ${payment.amount_minor + 1},
          'MYR', 'Too much', '2026-12-14T04:00:00.000Z', 'raw-refund', 'fp', '2026-12-14T04:00:00.000Z', '2026-12-14T04:00:00.000Z')
      `),
    ).toThrow(/refund_exceeds_payment/)
  })

  it('cancels future bookings and revokes live entitlements even after a partial revoke', async () => {
    const { app, env, testDb } = setup()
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

    const entitlement = testDb.sqlite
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

    testDb.sqlite.exec(`
      UPDATE fulfillments SET revoked_at = '2026-12-14T04:00:00.000Z', revoked_by_user_id = '${KENNEDY_ID}', revoke_reason = 'Partial'
    `)
    const batchesBefore = testDb.stats.batches
    const revokeRes = await app.request(
      `/staff/sales/${sale.id}/revoke`,
      { method: 'POST', headers: staffHeaders(), body: JSON.stringify({ reason: 'Chargeback' }) },
      env,
    )
    expect(revokeRes.status).toBe(200)
    expect(testDb.stats.batches - batchesBefore).toBe(1)

    const liveEntitlements = testDb.sqlite
      .query(`SELECT count(*) AS n FROM entitlements WHERE member_id = ? AND revoked_at IS NULL`)
      .get(MEMBER_ID) as { n: number }
    expect(liveEntitlements.n).toBe(0)
    const liveBookings = testDb.sqlite
      .query(`SELECT count(*) AS n FROM bookings WHERE entitlement_id = ? AND cancelled_at IS NULL`)
      .get(entitlement.id) as { n: number }
    expect(liveBookings.n).toBe(0)
  })

  it('answers 500 on a failed WorkOS event and processes it again on redelivery', async () => {
    const { app, env, testDb } = setup()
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
    const row = testDb.sqlite
      .query(`SELECT attempts FROM workos_events WHERE workos_id = 'event_retry_1'`)
      .get() as { attempts: number }
    expect(row.attempts).toBe(2)
    const membership = testDb.sqlite
      .query(`SELECT role FROM organization_memberships WHERE workos_id = 'om_new_coach'`)
      .get() as { role: string } | null
    expect(membership?.role).toBe('receptionist')
  })

  it('ignores WorkOS events older than the stored record and events for deleted records', async () => {
    const { app, env, testDb } = setup()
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
    const name = testDb.sqlite.query(`SELECT first_name FROM users WHERE workos_id = 'user_kennedy'`).get() as {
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
    const revived = testDb.sqlite
      .query(`SELECT count(*) AS n FROM organization_memberships WHERE workos_id = 'om_gone'`)
      .get() as { n: number }
    expect(revived.n).toBe(0)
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
