import type { Database, SQLQueryBindings } from 'bun:sqlite'
import { afterEach, describe, expect, it } from 'bun:test'
import { createTestD1, type TestD1 } from '../test/d1.ts'

const TS = '2026-12-01T00:00:00.000Z'

function insert(sqlite: Database, table: string, row: Record<string, SQLQueryBindings>) {
  const columns = Object.keys(row)
  sqlite
    .query(`INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`)
    .run(...Object.values(row))
}

function seedSale(sqlite: Database, organizationId: string, suffix: string) {
  insert(sqlite, 'organizations', {
    id: organizationId,
    name: `Gym ${suffix}`,
    slug: `gym-${suffix}`,
    timezone: 'UTC',
    currency: 'MYR',
    published: 1,
    created_at: TS,
    updated_at: TS,
  })
  insert(sqlite, 'members', {
    id: `mem-${suffix}`,
    organization_id: organizationId,
    name: 'Alex',
    email: `alex-${suffix}@example.com`,
    created_at: TS,
    updated_at: TS,
  })
  insert(sqlite, 'products', {
    id: `prod-${suffix}`,
    organization_id: organizationId,
    name: 'Monthly',
    created_at: TS,
    updated_at: TS,
  })
  insert(sqlite, 'product_variants', {
    id: `var-${suffix}`,
    organization_id: organizationId,
    product_id: `prod-${suffix}`,
    created_at: TS,
    updated_at: TS,
  })
  insert(sqlite, 'prices', {
    id: `price-${suffix}`,
    organization_id: organizationId,
    product_id: `prod-${suffix}`,
    variant_id: `var-${suffix}`,
    label: 'Month',
    amount_minor: 10000,
    currency: 'MYR',
    duration_days: 30,
    created_at: TS,
    updated_at: TS,
  })
  insert(sqlite, 'sales', {
    id: `sale-${suffix}`,
    organization_id: organizationId,
    member_id: `mem-${suffix}`,
    currency: 'MYR',
    total_minor: 10000,
    purchased_at: TS,
    idempotency_key: `sale-${suffix}`,
    request_fingerprint: 'fp',
    channel: 'online',
    number_sequence: 1,
    number: '1',
    created_at: TS,
    updated_at: TS,
  })
}

function lineItem(suffix: string, overrides: Record<string, SQLQueryBindings> = {}) {
  return {
    id: `line-${suffix}`,
    organization_id: `org-${suffix}`,
    sale_id: `sale-${suffix}`,
    price_id: `price-${suffix}`,
    product_id: `prod-${suffix}`,
    variant_id: `var-${suffix}`,
    product_name: 'Monthly',
    price_label: 'Month',
    unit_amount_minor: 10000,
    total_minor: 10000,
    currency: 'MYR',
    terms: '{}',
    created_at: TS,
    updated_at: TS,
    ...overrides,
  }
}

describe('Drizzle-generated D1 schema', () => {
  const dbs: TestD1[] = []

  function setup() {
    const testDb = createTestD1()
    dbs.push(testDb)
    return testDb
  }

  afterEach(() => {
    while (dbs.length > 0) {
      dbs.pop()?.close()
    }
  })

  it('enforces tenant composite foreign keys and check constraints', () => {
    const { sqlite } = setup()

    sqlite
      .query(
        `INSERT INTO organizations (id, name, slug, timezone, currency, published, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run('org-1', 'Chainsaw Gym', 'chainsaw', 'Asia/Kuala_Lumpur', 'MYR', 1, TS, TS)

    sqlite
      .query(
        `INSERT INTO organizations (id, name, slug, timezone, currency, published, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run('org-2', 'Other Gym', 'other', 'UTC', 'USD', 1, TS, TS)

    sqlite
      .query(
        `INSERT INTO locations (id, organization_id, name, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run('loc-2', 'org-2', 'Other Floor', TS, TS)

    expect(() => {
      sqlite
        .query(
          `INSERT INTO programs (id, organization_id, location_id, name, kind, capacity, duration_minutes, published, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run('prog-cross-org', 'org-1', 'loc-2', 'Cross Tenant', 'group_class', 10, 60, 1, TS, TS)
    }).toThrow()

    expect(() => {
      sqlite
        .query(
          `INSERT INTO features (id, organization_id, key, state, enabled, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .run('feat-bad', 'org-1', 'gym_site', 'off', 1, TS, TS)
    }).toThrow()
  })

  it('enforces case-insensitive member email uniqueness per organization', () => {
    const { sqlite } = setup()

    sqlite
      .query(
        `INSERT INTO organizations (id, name, slug, timezone, currency, published, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run('org-1', 'Chainsaw Gym', 'chainsaw', 'Asia/Kuala_Lumpur', 'MYR', 1, TS, TS)

    sqlite
      .query(
        `INSERT INTO members (id, organization_id, name, email, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run('mem-1', 'org-1', 'Alex', 'Alex@Example.com', TS, TS)

    expect(() => {
      sqlite
        .query(
          `INSERT INTO members (id, organization_id, name, email, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .run('mem-2', 'org-1', 'Alex Duplicate', 'alex@example.com', TS, TS)
    }).toThrow()
  })

  it('keeps a line item variant inside its product and organization', () => {
    const { sqlite } = setup()
    seedSale(sqlite, 'org-a', 'a')
    seedSale(sqlite, 'org-b', 'b')
    insert(sqlite, 'product_variants', {
      id: 'var-a-other',
      organization_id: 'org-a',
      product_id: 'prod-a',
      name: 'Other',
      created_at: TS,
      updated_at: TS,
    })

    expect(() => insert(sqlite, 'sale_line_items', lineItem('a', { variant_id: 'var-b' }))).toThrow()
    insert(sqlite, 'sale_line_items', lineItem('a', { variant_id: 'var-a-other' }))
    insert(sqlite, 'sale_line_items', lineItem('b', { variant_id: null }))
  })

  it('keeps a renewal inside the organization of the line item it renews', () => {
    const { sqlite } = setup()
    seedSale(sqlite, 'org-a', 'a')
    seedSale(sqlite, 'org-b', 'b')
    insert(sqlite, 'sale_line_items', lineItem('a'))
    const renewal = {
      organization_id: 'org-b',
      member_id: 'mem-b',
      currency: 'MYR',
      total_minor: 10000,
      purchased_at: TS,
      request_fingerprint: 'fp',
      channel: 'online',
      created_at: TS,
      updated_at: TS,
    }

    expect(() =>
      insert(sqlite, 'sales', {
        ...renewal,
        id: 'sale-b-renew',
        idempotency_key: 'renew',
        number_sequence: 2,
        number: '2',
        renews_line_item_id: 'line-a',
      }),
    ).toThrow()
    expect(() =>
      sqlite.query(`UPDATE sales SET renews_line_item_id = 'line-a' WHERE id = 'sale-b'`).run(),
    ).toThrow()
  })

  it('blocks updates to payments, refunds and sale line items', () => {
    const { sqlite } = setup()
    seedSale(sqlite, 'org-a', 'a')
    insert(sqlite, 'sale_line_items', lineItem('a'))
    insert(sqlite, 'payments', {
      id: 'pay-a',
      organization_id: 'org-a',
      sale_id: 'sale-a',
      amount_minor: 10000,
      currency: 'MYR',
      payment_method: 'online',
      provider: 'test',
      received_at: TS,
      idempotency_key: 'pay-a',
      request_fingerprint: 'fp',
      created_at: TS,
      updated_at: TS,
    })

    expect(() => sqlite.query(`UPDATE payments SET reference = 'x' WHERE id = 'pay-a'`).run()).toThrow(
      'record_immutable',
    )
    expect(() => sqlite.query(`UPDATE sale_line_items SET quantity = 1 WHERE id = 'line-a'`).run()).toThrow(
      'record_immutable',
    )
    expect(
      sqlite
        .query(`SELECT count(*) AS triggers FROM sqlite_master WHERE type = 'trigger' AND name = 'refunds_immutable'`)
        .get(),
    ).toEqual({ triggers: 1 })
  })

  it('blocks an update that makes membership periods overlap', () => {
    const { sqlite } = setup()
    seedSale(sqlite, 'org-a', 'a')
    insert(sqlite, 'sale_line_items', lineItem('a', { id: 'line-p1' }))
    insert(sqlite, 'sale_line_items', lineItem('a', { id: 'line-p2' }))
    insert(sqlite, 'memberships', {
      id: 'ms-a',
      organization_id: 'org-a',
      member_id: 'mem-a',
      created_at: TS,
      updated_at: TS,
    })
    for (const { id, startsAt, endsAt } of [
      { id: 'p1', startsAt: '2026-12-01T00:00:00.000Z', endsAt: '2026-12-31T00:00:00.000Z' },
      { id: 'p2', startsAt: '2026-12-31T00:00:00.000Z', endsAt: '2027-01-30T00:00:00.000Z' },
    ]) {
      insert(sqlite, 'fulfillments', {
        id: `ful-${id}`,
        organization_id: 'org-a',
        sale_line_item_id: `line-${id}`,
        member_id: 'mem-a',
        fulfilled_at: TS,
        created_at: TS,
        updated_at: TS,
      })
      insert(sqlite, 'membership_periods', {
        id,
        organization_id: 'org-a',
        membership_id: 'ms-a',
        fulfillment_id: `ful-${id}`,
        starts_at: startsAt,
        ends_at: endsAt,
        created_at: TS,
        updated_at: TS,
      })
    }

    expect(() =>
      sqlite.query(`UPDATE membership_periods SET ends_at = '2027-01-15T00:00:00.000Z' WHERE id = 'p1'`).run(),
    ).toThrow('membership_period_overlap')
    sqlite.query(`UPDATE membership_periods SET ends_at = '2026-12-30T00:00:00.000Z' WHERE id = 'p1'`).run()
  })
})
