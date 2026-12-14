import { afterEach, describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { Schemas } from '@flowfokus/api'
import { Effect } from 'effect'
import { createApp } from '../app.ts'
import { DatabaseError } from '../db/client.ts'
import type { EnvBindings } from '../env.ts'
import { replayOnKeyCollision } from '../http/idempotency.ts'
import { ORGANIZATION_HEADER } from '../http/organization.ts'
import { createTestD1, type TestD1 } from '../test/d1.ts'

const SEED_SQL = readFileSync(resolve(import.meta.dirname, '../../seeds/local.sql'), 'utf8')
const NOW = new Date('2026-12-14T04:00:00.000Z')
const NOW_ISO = NOW.toISOString()
const DEMO_TOKEN = 'flowfokus-test-demo-token-123456'
const ORG_ID = '00000000-0000-4000-8000-000000000001'
const OCCURRENCE_ID = '00000000-0000-4000-8000-000000000008'
const MEMBER_ID = '00000000-0000-4000-8000-000000000041'
const KENNEDY_ID = '00000000-0000-4000-8000-000000000004'
const LOCATION_ID = '00000000-0000-4000-8000-000000000003'
const MEMBERSHIP_PRICE_ID = '00000000-0000-4000-8000-000000000012'

const staffHeaders = (extra: Record<string, string> = {}) => ({
  Authorization: `Bearer ${DEMO_TOKEN}`,
  [ORGANIZATION_HEADER]: 'chainsaw',
  'Content-Type': 'application/json',
  ...extra,
})

const uuid = (n: number) => `00000000-0000-4000-a000-${n.toString().padStart(12, '0')}`

describe('write guards for void sales, cancelled times, large revokes, and key collisions', () => {
  const dbs: TestD1[] = []

  function setup() {
    const testDb = createTestD1()
    dbs.push(testDb)
    testDb.sqlite.exec(SEED_SQL)
    const app = createApp({ now: () => NOW })
    const env: EnvBindings = {
      DB: testDb.d1,
      FLOWFOKUS_ENV: 'test',
      FLOWFOKUS_DEMO_MODE: 'true',
      FLOWFOKUS_DEMO_TOKEN: DEMO_TOKEN,
    }
    return { testDb, app, env }
  }

  afterEach(() => {
    while (dbs.length > 0) dbs.pop()?.close()
  })

  async function recordSale(app: ReturnType<typeof createApp>, env: EnvBindings, key: string) {
    const res = await app.request(
      '/staff/sales',
      {
        method: 'POST',
        headers: staffHeaders({ 'Idempotency-Key': key }),
        body: JSON.stringify({ member_id: MEMBER_ID, location_id: LOCATION_ID, price_id: MEMBERSHIP_PRICE_ID }),
      },
      env,
    )
    expect(res.status).toBe(201)
    return ((await res.json()) as { data: Schemas['Sale'] }).data
  }

  it('refuses money or delivery on a void sale, and a void after money or delivery', async () => {
    const { app, env, testDb } = setup()
    const db = testDb.sqlite
    const voided = await recordSale(app, env, 'void-guard-sale-1')
    db.exec(`UPDATE sales SET voided_at = '${NOW_ISO}', voided_by_user_id = '${KENNEDY_ID}', void_reason = 'Mistake' WHERE id = '${voided.id}'`)
    expect(() =>
      db.exec(`
        INSERT INTO payments (id, organization_id, sale_id, amount_minor, currency, payment_method, received_at, idempotency_key, request_fingerprint, created_at, updated_at)
        VALUES ('${uuid(1)}', '${ORG_ID}', '${voided.id}', 100, 'MYR', 'cash', '${NOW_ISO}', 'late-pay', 'fp', '${NOW_ISO}', '${NOW_ISO}')
      `),
    ).toThrow(/sale_voided/)
    expect(() =>
      db.exec(`
        INSERT INTO fulfillments (id, organization_id, sale_line_item_id, member_id, fulfilled_at, created_at, updated_at)
        VALUES ('${uuid(2)}', '${ORG_ID}', '${voided.line_items[0]!.id}', '${MEMBER_ID}', '${NOW_ISO}', '${NOW_ISO}', '${NOW_ISO}')
      `),
    ).toThrow(/sale_voided/)

    const paid = await recordSale(app, env, 'void-guard-sale-2')
    db.exec(`UPDATE sales SET paid_minor = 100 WHERE id = '${paid.id}'`)
    expect(() => db.exec(`UPDATE sales SET voided_at = '${NOW_ISO}', voided_by_user_id = '${KENNEDY_ID}', void_reason = 'Mistake' WHERE id = '${paid.id}'`)).toThrow(
      /sale_not_voidable/,
    )
  })

  it('refuses a booking on a cancelled time', () => {
    const { testDb } = setup()
    const db = testDb.sqlite
    db.exec('PRAGMA foreign_keys = OFF;')
    db.exec(`UPDATE occurrences SET cancelled_at = '${NOW_ISO}', cancel_reason = 'Closed' WHERE id = '${OCCURRENCE_ID}'`)
    expect(() =>
      db.exec(`
        INSERT INTO bookings (id, organization_id, guest_name, holder_member_id, occurrence_id, entitlement_id, confirmed_at, created_at, updated_at)
        VALUES ('${uuid(3)}', '${ORG_ID}', 'Guest', '${MEMBER_ID}', '${OCCURRENCE_ID}', 'entitlement-placeholder', '${NOW_ISO}', '${NOW_ISO}', '${NOW_ISO}')
      `),
    ).toThrow(/occurrence_unavailable/)
  })

  it('revokes a sale with more entitlements than D1 binds in one query', async () => {
    const { app, env, testDb } = setup()
    const sale = await recordSale(app, env, 'large-revoke-sale')
    await app.request(
      `/staff/sales/${sale.id}/payments`,
      {
        method: 'POST',
        headers: staffHeaders({ 'Idempotency-Key': 'large-revoke-pay' }),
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
    const db = testDb.sqlite
    const grant = db.query('SELECT id FROM benefit_grants LIMIT 1').get() as { id: string }
    for (let i = 0; i < 150; i += 1) {
      db.exec(`
        INSERT INTO entitlements (id, organization_id, benefit_grant_id, member_id, kind, name, starts_at, ends_at, created_at, updated_at)
        VALUES ('${uuid(100 + i)}', '${ORG_ID}', '${grant.id}', '${MEMBER_ID}', 'gym_access', 'Extra ${i}',
          '${NOW_ISO}', '2027-12-01T00:00:00.000Z', '${NOW_ISO}', '${NOW_ISO}')
      `)
    }
    const revokeRes = await app.request(
      `/staff/sales/${sale.id}/revoke`,
      { method: 'POST', headers: staffHeaders(), body: JSON.stringify({ reason: 'Chargeback' }) },
      env,
    )
    expect(revokeRes.status).toBe(200)
    const live = db.query('SELECT count(*) AS n FROM entitlements WHERE revoked_at IS NULL').get() as { n: number }
    expect(live.n).toBe(0)
  })

  it('runs an operation again after another request takes its idempotency key', async () => {
    let attempts = 0
    const operation = Effect.suspend(() => {
      attempts += 1
      return attempts === 1
        ? Effect.fail(
            new DatabaseError({
              cause: new Error('UNIQUE constraint failed: sales.organization_id, sales.idempotency_key'),
            }),
          )
        : Effect.succeed('replayed')
    })
    const result = await Effect.runPromise(operation.pipe(replayOnKeyCollision))
    expect(result).toBe('replayed')
    expect(attempts).toBe(2)
  })
})
