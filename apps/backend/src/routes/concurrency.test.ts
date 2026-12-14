import { afterEach, describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { Schemas } from '@flowfokus/api'
import { drizzle } from 'drizzle-orm/d1'
import { createApp } from '../app.ts'
import * as schema from '../db/schema.ts'
import { buildCancelStatements } from '../domain/bookings/index.ts'
import type { EnvBindings } from '../env.ts'
import { ORGANIZATION_HEADER } from '../http/organization.ts'
import { signWorkosWebhook } from '../integrations/workos.ts'
import { createTestD1, type TestD1 } from '../test/d1.ts'

const SEED_SQL = readFileSync(resolve(import.meta.dirname, '../../seeds/local.sql'), 'utf8')
const NOW = new Date('2026-12-14T04:00:00.000Z')
const NOW_ISO = NOW.toISOString()
const DEMO_TOKEN = 'flowfokus-test-demo-token-123456'
const WEBHOOK_SECRET = 'whsec_test_secret_123456'
const ORG_ID = '00000000-0000-4000-8000-000000000001'
const OCCURRENCE_ID = '00000000-0000-4000-8000-000000000008'
const MEMBER_ID = '00000000-0000-4000-8000-000000000041'
const LOCATION_ID = '00000000-0000-4000-8000-000000000003'
const MEMBERSHIP_PRICE_ID = '00000000-0000-4000-8000-000000000012'

const staffHeaders = (extra: Record<string, string> = {}) => ({
  Authorization: `Bearer ${DEMO_TOKEN}`,
  [ORGANIZATION_HEADER]: 'chainsaw',
  'Content-Type': 'application/json',
  ...extra,
})

const uuid = (n: number) => `00000000-0000-4000-9000-${n.toString().padStart(12, '0')}`

describe('concurrent writes and large records', () => {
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
      WORKOS_WEBHOOK_SECRET: WEBHOOK_SECRET,
      WORKOS_API_KEY: 'sk_test_mock',
    }
    return { testDb, app, env }
  }

  afterEach(() => {
    while (dbs.length > 0) dbs.pop()?.close()
  })

  function seedBookedUses(testDb: TestD1, count: number) {
    const db = testDb.sqlite
    db.exec('PRAGMA foreign_keys = OFF;')
    db.exec(`UPDATE occurrences SET capacity = ${count + 10} WHERE id = '${OCCURRENCE_ID}'`)
    const entitlementId = uuid(1)
    db.exec(`
      INSERT INTO entitlements (id, organization_id, benefit_grant_id, member_id, kind, name, starts_at, ends_at, used_count, created_at, updated_at)
      VALUES ('${entitlementId}', '${ORG_ID}', 'grant-placeholder', '${MEMBER_ID}', 'program_access', 'Classes',
        '2026-12-01T00:00:00.000Z', '2027-12-01T00:00:00.000Z', ${count}, '${NOW_ISO}', '${NOW_ISO}')
    `)
    for (let i = 0; i < count; i += 1) {
      const bookingId = uuid(1000 + i)
      db.exec(`
        INSERT INTO bookings (id, organization_id, guest_name, holder_member_id, occurrence_id, entitlement_id, confirmed_at, created_at, updated_at)
        VALUES ('${bookingId}', '${ORG_ID}', 'Guest ${i}', '${MEMBER_ID}', '${OCCURRENCE_ID}', '${entitlementId}',
          '${NOW_ISO}', '${NOW_ISO}', '${NOW_ISO}')
      `)
      db.exec(`
        INSERT INTO entitlement_usages (id, organization_id, entitlement_id, booking_id, used_at, created_at, updated_at)
        VALUES ('${uuid(5000 + i)}', '${ORG_ID}', '${entitlementId}', '${bookingId}', '${NOW_ISO}', '${NOW_ISO}', '${NOW_ISO}')
      `)
    }
    return entitlementId
  }

  const usedCount = (testDb: TestD1, entitlementId: string) =>
    (testDb.sqlite.query(`SELECT used_count AS n FROM entitlements WHERE id = '${entitlementId}'`).get() as { n: number })
      .n

  it('returns a use once when two cancellations of one booking race', async () => {
    const { testDb } = setup()
    const entitlementId = seedBookedUses(testDb, 2)
    const db = drizzle(testDb.d1, { schema })
    const [booking] = await db.select().from(schema.bookings).limit(1)
    const [usage] = await db.select().from(schema.entitlementUsages).limit(1)
    const options = { actorUserId: null, reason: 'Race', nowIso: NOW_ISO }
    const [first, ...rest] = buildCancelStatements(db, booking!, usage, options)
    await db.batch([first!, ...rest])
    const [again, ...againRest] = buildCancelStatements(db, booking!, usage, options)
    await db.batch([again!, ...againRest])
    expect(usedCount(testDb, entitlementId)).toBe(1)
  })

  it('cancels an occurrence with more bookings than D1 binds in one query', async () => {
    const { app, env, testDb } = setup()
    const entitlementId = seedBookedUses(testDb, 120)
    const res = await app.request(
      `/staff/occurrences/${OCCURRENCE_ID}/cancel`,
      { method: 'POST', headers: staffHeaders(), body: JSON.stringify({ reason: 'Coach is sick' }) },
      env,
    )
    expect(res.status).toBe(200)
    const live = testDb.sqlite
      .query(`SELECT count(*) AS n FROM bookings WHERE occurrence_id = '${OCCURRENCE_ID}' AND cancelled_at IS NULL`)
      .get() as { n: number }
    expect(live.n).toBe(0)
    expect(usedCount(testDb, entitlementId)).toBe(0)
  })

  it('finds an older member by name after the newest 500', async () => {
    const { app, env, testDb } = setup()
    const db = testDb.sqlite
    db.exec(`
      INSERT INTO members (id, organization_id, name, email, created_at, updated_at)
      VALUES ('${uuid(9)}', '${ORG_ID}', 'Zebediah Oldest', 'zeb@example.test', '2020-01-01T00:00:00.000Z', '2020-01-01T00:00:00.000Z')
    `)
    for (let i = 0; i < 520; i += 1) {
      db.exec(`
        INSERT INTO members (id, organization_id, name, email, created_at, updated_at)
        VALUES ('${uuid(20000 + i)}', '${ORG_ID}', 'Member ${i}', 'member${i}@example.test', '${NOW_ISO}', '${NOW_ISO}')
      `)
    }
    const res = await app.request('/staff/members?q=zebediah', { headers: staffHeaders() }, env)
    const data = ((await res.json()) as { data: Schemas['Member'][] }).data
    expect(data.map((m) => m.name)).toEqual(['Zebediah Oldest'])
  })

  it('saves nothing when a product has no variants', async () => {
    const { app, env, testDb } = setup()
    const before = testDb.sqlite.query('SELECT count(*) AS n FROM products').get() as { n: number }
    const res = await app.request(
      '/staff/products',
      { method: 'POST', headers: staffHeaders(), body: JSON.stringify({ name: 'Empty', variants: [] }) },
      env,
    )
    expect(res.status).toBe(422)
    const after = testDb.sqlite.query('SELECT count(*) AS n FROM products').get() as { n: number }
    expect(after.n).toBe(before.n)
  })

  it('keeps a rejoined teammate when an old membership deletion arrives late', async () => {
    const { app, env, testDb } = setup()
    testDb.sqlite.exec(
      `UPDATE organization_memberships SET workos_id = 'om_current' WHERE user_id = (SELECT id FROM users WHERE workos_id = 'user_kennedy')`,
    )
    const body = JSON.stringify({
      id: 'event_old_om_deleted',
      event: 'organization_membership.deleted',
      created_at: '2026-12-14T03:59:00.000Z',
      data: { id: 'om_previous', organization_id: 'org_chainsaw', user_id: 'user_kennedy', status: 'active' },
    })
    const signature = await signWorkosWebhook(body, WEBHOOK_SECRET, NOW)
    const res = await app.request(
      '/webhooks/workos',
      { method: 'POST', headers: { 'Content-Type': 'application/json', 'WorkOS-Signature': signature }, body },
      env,
    )
    expect(res.status).toBe(200)
    const row = testDb.sqlite
      .query(`SELECT workos_deleted_at AS deletedAt FROM organization_memberships WHERE workos_id = 'om_current'`)
      .get() as { deletedAt: string | null }
    expect(row.deletedAt).toBeNull()
  })

  it('numbers sales from the counter at write time', async () => {
    const { app, env, testDb } = setup()
    testDb.sqlite.exec(
      `UPDATE organizations SET sale_number_prefix = 'S-', sale_number_suffix = '/A', next_sale_number = 2001 WHERE id = '${ORG_ID}'`,
    )
    const sell = (key: string) =>
      app.request(
        '/staff/sales',
        {
          method: 'POST',
          headers: staffHeaders({ 'Idempotency-Key': key }),
          body: JSON.stringify({ member_id: MEMBER_ID, location_id: LOCATION_ID, price_id: MEMBERSHIP_PRICE_ID }),
        },
        env,
      )
    const numbers: string[] = []
    for (const key of ['sale-number-1', 'sale-number-2']) {
      const res = await sell(key)
      expect(res.status).toBe(201)
      numbers.push(((await res.json()) as { data: Schemas['Sale'] }).data.number)
    }
    expect(numbers).toEqual(['S-2001/A', 'S-2002/A'])
    const sequences = testDb.sqlite.query('SELECT number_sequence AS n FROM sales ORDER BY n').all() as { n: number }[]
    expect(sequences.map((row) => row.n)).toEqual([2001, 2002])
  })

  it('refuses overlapping membership time, a reused link code, and a relinked member', () => {
    const { testDb } = setup()
    const db = testDb.sqlite
    db.exec('PRAGMA foreign_keys = OFF;')
    const insertPeriod = (id: string, fulfillmentId: string, startsAt: string, endsAt: string) =>
      db.exec(`
        INSERT INTO membership_periods (id, organization_id, membership_id, fulfillment_id, starts_at, ends_at, created_at, updated_at)
        VALUES ('${id}', '${ORG_ID}', 'membership-x', '${fulfillmentId}', '${startsAt}', '${endsAt}', '${NOW_ISO}', '${NOW_ISO}')
      `)
    insertPeriod(uuid(31), 'f1', '2026-12-01T00:00:00.000Z', '2026-12-31T00:00:00.000Z')
    insertPeriod(uuid(32), 'f2', '2026-12-31T00:00:00.000Z', '2027-01-30T00:00:00.000Z')
    expect(() => insertPeriod(uuid(33), 'f3', '2026-12-15T00:00:00.000Z', '2027-01-14T00:00:00.000Z')).toThrow(
      /membership_period_overlap/,
    )

    db.exec(`
      INSERT INTO member_link_codes (id, organization_id, member_id, code_digest, created_by_user_id, expires_at, used_at, used_by_user_id, created_at, updated_at)
      VALUES ('${uuid(41)}', '${ORG_ID}', '${MEMBER_ID}', 'digest', 'staff-a', '2027-01-01T00:00:00.000Z', '${NOW_ISO}', 'user-a', '${NOW_ISO}', '${NOW_ISO}')
    `)
    expect(() =>
      db.exec(`UPDATE member_link_codes SET used_at = '${NOW_ISO}', used_by_user_id = 'user-b' WHERE id = '${uuid(41)}'`),
    ).toThrow(/link_code_used/)

    db.exec(`UPDATE members SET user_id = NULL WHERE id = '${MEMBER_ID}'`)
    db.exec(`UPDATE members SET user_id = 'user-a' WHERE id = '${MEMBER_ID}'`)
    expect(() => db.exec(`UPDATE members SET user_id = 'user-b' WHERE id = '${MEMBER_ID}'`)).toThrow(
      /member_already_linked/,
    )
  })
})
