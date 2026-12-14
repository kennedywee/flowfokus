import { afterEach, describe, expect, it } from 'bun:test'
import type { Schemas } from '@flowfokus/api'
import { createApp } from '../app.ts'
import { ORGANIZATION_HEADER } from '../http/organization.ts'
import { createTestD1, type TestD1 } from '../test/d1.ts'

const NOW = new Date('2026-12-14T04:00:00.000Z')
const TS = '2026-12-01T00:00:00.000Z'

function seedGym(testDb: TestD1, options: { published?: boolean; featureState?: string; featureEnabled?: boolean } = {}) {
  const { published = true, featureState = 'on', featureEnabled = false } = options
  const db = testDb.sqlite

  db.query(
    `INSERT INTO organizations (id, name, slug, timezone, currency, published, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run('org-1', 'Chainsaw Gym', 'chainsaw', 'Asia/Kuala_Lumpur', 'MYR', published ? 1 : 0, TS, TS)

  db.query(
    `INSERT INTO features (id, organization_id, key, state, enabled, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run('feat-1', 'org-1', 'gym_site', featureState, featureEnabled ? 1 : 0, TS, TS)

  db.query(
    `INSERT INTO locations (id, organization_id, name, address, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run('loc-1', 'org-1', 'Main Floor', '88 Jalan Bangsar', TS, TS)

  db.query(
    `INSERT INTO locations (id, organization_id, name, address, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run('loc-2', 'org-1', 'Annex Studio', null, TS, TS)
}

describe('health and public API routes', () => {
  const dbs: TestD1[] = []

  function setup() {
    const testDb = createTestD1()
    dbs.push(testDb)
    const app = createApp({ now: () => NOW })
    return { testDb, app }
  }

  afterEach(() => {
    while (dbs.length > 0) {
      dbs.pop()?.close()
    }
  })

  it('answers liveness and readiness probes', async () => {
    const { testDb, app } = setup()

    const up = await app.request('/up', {}, { DB: testDb.d1 })
    expect(up.status).toBe(200)
    expect(await up.json()).toEqual({ data: { status: 'ok' } })

    const ready = await app.request('/ready', {}, { DB: testDb.d1 })
    expect(ready.status).toBe(200)
    expect(await ready.json()).toEqual({ data: { status: 'ok' } })

    const failingDb = {
      prepare() {
        return {
          first() {
            return Promise.reject(new Error('offline'))
          },
        }
      },
    } as unknown as D1Database

    const unready = await app.request('/ready', {}, { DB: failingDb })
    expect(unready.status).toBe(503)
    expect(await unready.json()).toEqual({
      error: { code: 'database_unavailable', message: 'The database is not available.' },
    })
  })

  it('enforces Flowfokus-Organization header, published flag, and gym_site feature', async () => {
    const { testDb, app } = setup()
    seedGym(testDb)

    const missing = await app.request('/public/organization', {}, { DB: testDb.d1 })
    expect(missing.status).toBe(400)
    expect((await missing.json()) as Schemas['ErrorResponse']).toEqual({
      error: {
        code: 'organization_required',
        message: 'Send the Flowfokus-Organization header with the gym slug.',
      },
    })

    const unknown = await app.request(
      '/public/organization',
      { headers: { [ORGANIZATION_HEADER]: 'unknown' } },
      { DB: testDb.d1 },
    )
    expect(unknown.status).toBe(404)

    const ok = await app.request(
      '/public/organization',
      { headers: { [ORGANIZATION_HEADER]: 'Chainsaw' } },
      { DB: testDb.d1, PAYMENTS_ENABLED: 'true' },
    )
    expect(ok.status).toBe(200)
    const body = (await ok.json()) as { data: Schemas['PublicOrganization'] }
    expect(body.data).toEqual({
      slug: 'chainsaw',
      name: 'Chainsaw Gym',
      timezone: 'Asia/Kuala_Lumpur',
      currency: 'MYR',
      online_payments: true,
      locations: [
        { name: 'Annex Studio', address: null },
        { name: 'Main Floor', address: '88 Jalan Bangsar' },
      ],
    })
  })

  it('hides organization when gym_site is off or disabled in labs', async () => {
    const offSetup = setup()
    seedGym(offSetup.testDb, { featureState: 'off', featureEnabled: false })
    const offRes = await offSetup.app.request(
      '/public/organization',
      { headers: { [ORGANIZATION_HEADER]: 'chainsaw' } },
      { DB: offSetup.testDb.d1 },
    )
    expect(offRes.status).toBe(404)

    const labsOnSetup = setup()
    seedGym(labsOnSetup.testDb, { featureState: 'labs', featureEnabled: true })
    const labsRes = await labsOnSetup.app.request(
      '/public/organization',
      { headers: { [ORGANIZATION_HEADER]: 'chainsaw' } },
      { DB: labsOnSetup.testDb.d1 },
    )
    expect(labsRes.status).toBe(200)
  })

  it('returns only published sellable products with variants, benefits, and prices', async () => {
    const { testDb, app } = setup()
    seedGym(testDb)
    const db = testDb.sqlite

    db.query(
      `INSERT INTO programs (id, organization_id, location_id, name, kind, capacity, duration_minutes, published, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run('prog-1', 'org-1', 'loc-1', 'Morning Muay Thai', 'group_class', 12, 60, 1, TS, TS)

    db.query(
      `INSERT INTO products (id, organization_id, name, description, kind, published, position, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run('prod-1', 'org-1', 'All-Access', 'Full gym and classes', 'membership', 1, 0, TS, TS)

    db.query(
      `INSERT INTO product_variants (id, organization_id, product_id, name, position, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run('var-1', 'org-1', 'prod-1', 'Standard', 0, TS, TS)

    db.query(
      `INSERT INTO product_benefits (id, organization_id, product_id, variant_id, location_id, kind, name, usage_limit, program_ids, program_kind, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run('ben-1', 'org-1', 'prod-1', 'var-1', 'loc-1', 'program_access', 'Muay Thai', 8, '["prog-1"]', null, TS, TS)

    db.query(
      `INSERT INTO prices (id, organization_id, product_id, variant_id, label, amount_minor, currency, duration_days, available, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run('price-1', 'org-1', 'prod-1', 'var-1', '30 days', 19900, 'MYR', 30, 1, TS, TS)

    db.query(
      `INSERT INTO products (id, organization_id, name, kind, published, position, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run('prod-hidden', 'org-1', 'Draft Pass', 'pass', 0, 1, TS, TS)

    const res = await app.request(
      '/public/products',
      { headers: { [ORGANIZATION_HEADER]: 'chainsaw' } },
      { DB: testDb.d1 },
    )
    expect(res.status).toBe(200)
    const body = (await res.json()) as { data: Schemas['PublicProduct'][] }
    expect(body.data).toHaveLength(1)
    expect(body.data[0]).toEqual({
      id: 'prod-1',
      name: 'All-Access',
      description: 'Full gym and classes',
      kind: 'membership',
      benefits: [
        {
          kind: 'program_access',
          name: 'Muay Thai',
          usage_limit: 8,
          location_name: 'Main Floor',
          program_kind: null,
          program_names: ['Morning Muay Thai'],
        },
      ],
      prices: [
        {
          id: 'price-1',
          variant_id: 'var-1',
          label: '30 days',
          amount_minor: 19900,
          currency: 'MYR',
          duration_days: 30,
        },
      ],
      variants: [
        {
          id: 'var-1',
          name: 'Standard',
          benefits: [
            {
              kind: 'program_access',
              name: 'Muay Thai',
              usage_limit: 8,
              location_name: 'Main Floor',
              program_kind: null,
              program_names: ['Morning Muay Thai'],
            },
          ],
          prices: [
            {
              id: 'price-1',
              variant_id: 'var-1',
              label: '30 days',
              amount_minor: 19900,
              currency: 'MYR',
              duration_days: 30,
            },
          ],
        },
      ],
    })
  })

  it('returns schedule with hosts, ticket prices, accepted offers, and live spot counts', async () => {
    const { testDb, app } = setup()
    seedGym(testDb)
    const db = testDb.sqlite

    db.query(
      `INSERT INTO users (id, workos_id, email, first_name, last_name, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run('user-1', 'workos-u1', 'coach@chainsaw.test', 'Maya', 'Tan', TS, TS)

    db.query(
      `INSERT INTO organization_memberships (id, organization_id, user_id, role, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run('om-1', 'org-1', 'user-1', 'owner', 'active', TS, TS)

    db.query(
      `INSERT INTO programs (id, organization_id, location_id, name, description, kind, capacity, duration_minutes, published, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run('prog-1', 'org-1', 'loc-1', 'Morning Muay Thai', 'Pads and drills', 'group_class', 5, 60, 1, TS, TS)

    db.query(
      `INSERT INTO program_hosts (id, organization_id, program_id, organization_membership_id, position, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run('ph-1', 'org-1', 'prog-1', 'om-1', 0, TS, TS)

    db.query(
      `INSERT INTO products (id, organization_id, name, kind, published, position, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run('offer-1', 'org-1', 'Class Pass', 'pass', 1, 0, TS, TS)

    db.query(
      `INSERT INTO product_variants (id, organization_id, product_id, position, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run('offer-var-1', 'org-1', 'offer-1', 0, TS, TS)

    db.query(
      `INSERT INTO product_benefits (id, organization_id, product_id, variant_id, kind, name, program_ids, program_kind, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run('offer-ben-1', 'org-1', 'offer-1', 'offer-var-1', 'program_access', 'Any class', '[]', 'group_class', TS, TS)

    db.query(
      `INSERT INTO prices (id, organization_id, product_id, variant_id, label, amount_minor, currency, duration_days, available, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run('offer-price-1', 'org-1', 'offer-1', 'offer-var-1', '30 days', 12000, 'MYR', 30, 1, TS, TS)

    db.query(
      `INSERT INTO products (id, organization_id, name, kind, published, position, program_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run('ticket-prod-1', 'org-1', 'Muay Thai Ticket', 'ticket', 1, 1, 'prog-1', TS, TS)

    db.query(
      `INSERT INTO product_variants (id, organization_id, product_id, position, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run('ticket-var-1', 'org-1', 'ticket-prod-1', 0, TS, TS)

    db.query(
      `INSERT INTO prices (id, organization_id, product_id, variant_id, label, amount_minor, currency, duration_days, available, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run('ticket-price-1', 'org-1', 'ticket-prod-1', 'ticket-var-1', 'Drop-in', 4500, 'MYR', null, 1, TS, TS)

    db.query(
      `INSERT INTO occurrences (id, organization_id, program_id, starts_at, ends_at, capacity, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run('occ-1', 'org-1', 'prog-1', '2026-12-15T01:00:00.000Z', '2026-12-15T02:00:00.000Z', 5, TS, TS)

    db.query(
      `INSERT INTO members (id, organization_id, name, email, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run('mem-1', 'org-1', 'Alex', 'alex@example.test', TS, TS)

    db.query(
      `INSERT INTO checkouts (id, organization_id, member_id, price_id, occurrence_id, amount_minor, currency, provider, provider_reference, status, expires_at, idempotency_key, request_fingerprint, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run('chk-1', 'org-1', 'mem-1', 'ticket-price-1', 'occ-1', 4500, 'MYR', 'test', 'ref-1', 'open', '2026-12-14T05:00:00.000Z', 'idk-1', 'fp-1', TS, TS)

    db.query(
      `INSERT INTO bookings (id, organization_id, holder_member_id, occurrence_id, checkout_id, held_until, guest_name, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run('book-active-hold', 'org-1', 'mem-1', 'occ-1', 'chk-1', '2026-12-14T05:00:00.000Z', 'Guest Active', TS, TS)

    db.query(
      `INSERT INTO bookings (id, organization_id, holder_member_id, occurrence_id, checkout_id, held_until, guest_name, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run('book-expired-hold', 'org-1', 'mem-1', 'occ-1', 'chk-1', '2026-12-14T03:00:00.000Z', 'Guest Expired', TS, TS)

    const badDays = await app.request(
      '/public/schedule?days=99',
      { headers: { [ORGANIZATION_HEADER]: 'chainsaw' } },
      { DB: testDb.d1 },
    )
    expect(badDays.status).toBe(400)

    const res = await app.request(
      '/public/schedule?days=7',
      { headers: { [ORGANIZATION_HEADER]: 'chainsaw' } },
      { DB: testDb.d1 },
    )
    expect(res.status).toBe(200)
    const body = (await res.json()) as Schemas['PublicScheduleResponse']
    expect(body.data.programs).toEqual([
      {
        id: 'prog-1',
        name: 'Morning Muay Thai',
        description: 'Pads and drills',
        kind: 'group_class',
        location_name: 'Main Floor',
        duration_minutes: 60,
        host_name: 'Maya Tan',
        ticket_prices: [
          {
            id: 'ticket-price-1',
            variant_id: 'ticket-var-1',
            label: 'Drop-in',
            amount_minor: 4500,
            currency: 'MYR',
            duration_days: null,
          },
        ],
        accepted_by: ['Class Pass'],
      },
    ])
    expect(body.data.occurrences).toEqual([
      {
        id: 'occ-1',
        program_id: 'prog-1',
        starts_at: '2026-12-15T01:00:00.000Z',
        ends_at: '2026-12-15T02:00:00.000Z',
        capacity: 5,
        spots_left: 4,
        bookable: true,
        cancelled: false,
      },
    ])
  })

  it('loads busy schedules exceeding 100 occurrences without hitting D1 parameter limits', async () => {
    const { testDb, app } = setup()
    seedGym(testDb)
    const db = testDb.sqlite

    db.query(
      `INSERT INTO programs (id, organization_id, location_id, name, kind, capacity, duration_minutes, published, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run('prog-busy', 'org-1', 'loc-1', 'Busy Class', 'group_class', 10, 60, 1, TS, TS)

    const baseMs = Date.parse('2026-12-14T00:00:00.000Z')
    for (let i = 0; i < 110; i += 1) {
      const start = new Date(baseMs + i * 2 * 3_600_000)
      const end = new Date(start.getTime() + 3_600_000)
      db.query(
        `INSERT INTO occurrences (id, organization_id, program_id, starts_at, ends_at, capacity, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(`occ-${i}`, 'org-1', 'prog-busy', start.toISOString(), end.toISOString(), 10, TS, TS)
    }

    const res = await app.request(
      '/public/schedule?days=14',
      { headers: { [ORGANIZATION_HEADER]: 'chainsaw' } },
      { DB: testDb.d1 },
    )
    expect(res.status).toBe(200)
    const body = (await res.json()) as Schemas['PublicScheduleResponse']
    expect(body.data.occurrences).toHaveLength(110)
  })

  it('respects local calendar days across fall-back and spring-forward clock changes', async () => {
    const fallDb = createTestD1()
    dbs.push(fallDb)
    fallDb.sqlite
      .query(
        `INSERT INTO organizations (id, name, slug, timezone, currency, published, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run('org-uk', 'London Gym', 'london', 'Europe/London', 'GBP', 1, TS, TS)
    fallDb.sqlite
      .query(
        `INSERT INTO features (id, organization_id, key, state, enabled, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run('feat-uk', 'org-uk', 'gym_site', 'on', 0, TS, TS)
    fallDb.sqlite
      .query(
        `INSERT INTO locations (id, organization_id, name, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run('loc-uk', 'org-uk', 'Soho', TS, TS)
    fallDb.sqlite
      .query(
        `INSERT INTO programs (id, organization_id, location_id, name, kind, capacity, duration_minutes, published, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run('prog-uk', 'org-uk', 'loc-uk', 'Late Class', 'group_class', 10, 30, 1, TS, TS)

    fallDb.sqlite
      .query(
        `INSERT INTO occurrences (id, organization_id, program_id, starts_at, ends_at, capacity, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run('occ-fall-late', 'org-uk', 'prog-uk', '2026-10-25T23:30:00.000Z', '2026-10-26T00:00:00.000Z', 10, TS, TS)
    fallDb.sqlite
      .query(
        `INSERT INTO occurrences (id, organization_id, program_id, starts_at, ends_at, capacity, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run('occ-fall-next', 'org-uk', 'prog-uk', '2026-10-26T00:00:00.000Z', '2026-10-26T00:30:00.000Z', 10, TS, TS)
    fallDb.sqlite
      .query(
        `INSERT INTO occurrences (id, organization_id, program_id, starts_at, ends_at, capacity, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run('occ-spring-last', 'org-uk', 'prog-uk', '2026-03-29T22:30:00.000Z', '2026-03-29T23:00:00.000Z', 10, TS, TS)
    fallDb.sqlite
      .query(
        `INSERT INTO occurrences (id, organization_id, program_id, starts_at, ends_at, capacity, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run('occ-spring-next', 'org-uk', 'prog-uk', '2026-03-29T23:30:00.000Z', '2026-03-30T00:00:00.000Z', 10, TS, TS)

    const fallApp = createApp({ now: () => new Date('2026-10-25T10:00:00.000Z') })
    const fallRes = await fallApp.request(
      '/public/schedule?days=1',
      { headers: { [ORGANIZATION_HEADER]: 'london' } },
      { DB: fallDb.d1 },
    )
    expect(fallRes.status).toBe(200)
    const fallBody = (await fallRes.json()) as Schemas['PublicScheduleResponse']
    expect(fallBody.data.occurrences.map((o) => o.id)).toEqual(['occ-fall-late'])

    const springApp = createApp({ now: () => new Date('2026-03-29T10:00:00.000Z') })
    const springRes = await springApp.request(
      '/public/schedule?days=1',
      { headers: { [ORGANIZATION_HEADER]: 'london' } },
      { DB: fallDb.d1 },
    )
    expect(springRes.status).toBe(200)
    const springBody = (await springRes.json()) as Schemas['PublicScheduleResponse']
    expect(springBody.data.occurrences.map((o) => o.id)).toEqual(['occ-spring-last'])
  })
})
