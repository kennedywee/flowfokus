import { afterEach, describe, expect, it } from 'bun:test'
import { createTestD1, type TestD1 } from '../test/d1.ts'

const TS = '2026-12-01T00:00:00.000Z'

function seedBaseFixtures(testDb: TestD1) {
  const db = testDb.sqlite
  db.query(
    `INSERT INTO organizations (id, name, slug, timezone, currency, published, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run('org-1', 'Chainsaw Gym', 'chainsaw', 'Asia/Kuala_Lumpur', 'MYR', 1, TS, TS)

  db.query(
    `INSERT INTO users (id, workos_id, email, first_name, last_name, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run('user-1', 'workos-u1', 'staff@chainsaw.test', 'Staff', 'One', TS, TS)

  db.query(
    `INSERT INTO locations (id, organization_id, name, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?)`,
  ).run('loc-1', 'org-1', 'Main Floor', TS, TS)

  db.query(
    `INSERT INTO members (id, organization_id, name, email, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run('mem-1', 'org-1', 'Member One', 'm1@example.test', TS, TS)

  db.query(
    `INSERT INTO products (id, organization_id, name, kind, published, position, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run('prod-1', 'org-1', 'Monthly', 'membership', 1, 0, TS, TS)

  db.query(
    `INSERT INTO product_variants (id, organization_id, product_id, position, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run('var-1', 'org-1', 'prod-1', 0, TS, TS)

  db.query(
    `INSERT INTO prices (id, organization_id, product_id, variant_id, label, amount_minor, currency, duration_days, available, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run('price-1', 'org-1', 'prod-1', 'var-1', '30 days', 10000, 'MYR', 30, 1, TS, TS)

  db.query(
    `INSERT INTO sales (id, organization_id, member_id, location_id, created_by_user_id, currency, total_minor, paid_minor, purchased_at, idempotency_key, request_fingerprint, channel, number_sequence, number, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run('sale-1', 'org-1', 'mem-1', 'loc-1', 'user-1', 'MYR', 10000, 10000, TS, 'sale-idk-1', 'fp-1', 'desk', 1001, '#1001', TS, TS)

  db.query(
    `INSERT INTO sale_line_items (id, organization_id, sale_id, price_id, product_id, variant_id, product_name, price_label, quantity, unit_amount_minor, total_minor, currency, terms, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run('sli-1', 'org-1', 'sale-1', 'price-1', 'prod-1', 'var-1', 'Monthly', '30 days', 1, 10000, 10000, 'MYR', '{}', TS, TS)

  db.query(
    `INSERT INTO payments (id, organization_id, sale_id, recorded_by_user_id, amount_minor, currency, payment_method, received_at, idempotency_key, request_fingerprint, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run('pay-1', 'org-1', 'sale-1', 'user-1', 10000, 'MYR', 'cash', TS, 'pay-idk-1', 'fp-1', TS, TS)
}

describe('D1 SQLite database protections', () => {
  const dbs: TestD1[] = []

  function setup() {
    const testDb = createTestD1()
    dbs.push(testDb)
    seedBaseFixtures(testDb)
    return testDb
  }

  afterEach(() => {
    while (dbs.length > 0) {
      dbs.pop()?.close()
    }
  })

  it('blocks updates to payments, refunds, and sale line items', () => {
    const { sqlite } = setup()

    expect(() => {
      sqlite.query(`UPDATE payments SET amount_minor = 5000 WHERE id = 'pay-1'`).run()
    }).toThrow('payments rows are immutable')

    expect(() => {
      sqlite.query(`UPDATE sale_line_items SET total_minor = 5000 WHERE id = 'sli-1'`).run()
    }).toThrow('sale_line_items rows are immutable')

    sqlite
      .query(
        `INSERT INTO refunds (id, organization_id, sale_id, payment_id, recorded_by_user_id, amount_minor, currency, reason, refunded_at, idempotency_key, request_fingerprint, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run('ref-1', 'org-1', 'sale-1', 'pay-1', 'user-1', 4000, 'MYR', 'Partial', TS, 'ref-idk-1', 'fp-1', TS, TS)

    expect(() => {
      sqlite.query(`UPDATE refunds SET amount_minor = 1000 WHERE id = 'ref-1'`).run()
    }).toThrow('refunds rows are immutable')
  })

  it('blocks price term edits while allowing availability and archive updates', () => {
    const { sqlite } = setup()

    expect(() => {
      sqlite.query(`UPDATE prices SET amount_minor = 20000 WHERE id = 'price-1'`).run()
    }).toThrow('price terms are immutable')

    expect(() => {
      sqlite.query(`UPDATE prices SET duration_days = 60 WHERE id = 'price-1'`).run()
    }).toThrow('price terms are immutable')

    sqlite.query(`UPDATE prices SET available = 0, archived_at = ? WHERE id = 'price-1'`).run(TS)
    const row = sqlite.query(`SELECT available, archived_at FROM prices WHERE id = 'price-1'`).get() as {
      available: number
      archived_at: string | null
    }
    expect(row).toEqual({ available: 0, archived_at: TS })
  })

  it('blocks immutable WorkOS event edits while allowing status and attempt updates', () => {
    const { sqlite } = setup()

    sqlite
      .query(
        `INSERT INTO workos_events (id, workos_id, event_type, organization_workos_id, occurred_at, payload, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run('evt-1', 'wevt_1', 'user.updated', 'org_workos_1', TS, '{"id":"u1"}', TS, TS)

    expect(() => {
      sqlite.query(`UPDATE workos_events SET payload = '{"id":"u2"}' WHERE id = 'evt-1'`).run()
    }).toThrow('accepted WorkOS events are immutable')

    expect(() => {
      sqlite.query(`UPDATE workos_events SET organization_workos_id = 'org_other' WHERE id = 'evt-1'`).run()
    }).toThrow('accepted WorkOS events are immutable')

    sqlite.query(`UPDATE workos_events SET status = 'processed', attempts = 1, processed_at = ? WHERE id = 'evt-1'`).run(TS)
  })

  it('blocks overlapping active membership periods while allowing adjacent or revoked periods', () => {
    const { sqlite } = setup()

    sqlite.query(`INSERT INTO memberships (id, organization_id, member_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`).run(
      'ms-1', 'org-1', 'mem-1', TS, TS,
    )

    for (const [fId, sliId, saleId, seq, num] of [
      ['ful-1', 'sli-1', 'sale-1', 1001, '#1001'],
      ['ful-2', 'sli-2', 'sale-2', 1002, '#1002'],
      ['ful-3', 'sli-3', 'sale-3', 1003, '#1003'],
    ] as const) {
      if (saleId !== 'sale-1') {
        sqlite.query(
          `INSERT INTO sales (id, organization_id, member_id, location_id, created_by_user_id, currency, total_minor, paid_minor, purchased_at, idempotency_key, request_fingerprint, channel, number_sequence, number, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(saleId, 'org-1', 'mem-1', 'loc-1', 'user-1', 'MYR', 10000, 10000, TS, `idk-${saleId}`, 'fp', 'desk', seq, num, TS, TS)

        sqlite.query(
          `INSERT INTO sale_line_items (id, organization_id, sale_id, price_id, product_id, variant_id, product_name, price_label, quantity, unit_amount_minor, total_minor, currency, terms, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(sliId, 'org-1', saleId, 'price-1', 'prod-1', 'var-1', 'Monthly', '30 days', 1, 10000, 10000, 'MYR', '{}', TS, TS)
      }

      sqlite.query(
        `INSERT INTO fulfillments (id, organization_id, sale_line_item_id, member_id, membership_id, fulfilled_by_user_id, fulfilled_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(fId, 'org-1', sliId, 'mem-1', 'ms-1', 'user-1', TS, TS, TS)
    }

    sqlite.query(
      `INSERT INTO membership_periods (id, organization_id, membership_id, fulfillment_id, starts_at, ends_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run('mp-1', 'org-1', 'ms-1', 'ful-1', '2026-12-01T00:00:00.000Z', '2026-12-31T00:00:00.000Z', TS, TS)

    expect(() => {
      sqlite.query(
        `INSERT INTO membership_periods (id, organization_id, membership_id, fulfillment_id, starts_at, ends_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run('mp-overlap', 'org-1', 'ms-1', 'ful-2', '2026-12-15T00:00:00.000Z', '2027-01-15T00:00:00.000Z', TS, TS)
    }).toThrow('membership_periods_no_overlap')

    sqlite.query(
      `INSERT INTO membership_periods (id, organization_id, membership_id, fulfillment_id, starts_at, ends_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run('mp-2', 'org-1', 'ms-1', 'ful-2', '2026-12-31T00:00:00.000Z', '2027-01-30T00:00:00.000Z', TS, TS)

    sqlite.query(`UPDATE membership_periods SET revoked_at = ? WHERE id = 'mp-1'`).run(TS)

    sqlite.query(
      `INSERT INTO membership_periods (id, organization_id, membership_id, fulfillment_id, starts_at, ends_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run('mp-3', 'org-1', 'ms-1', 'ful-3', '2026-12-10T00:00:00.000Z', '2026-12-20T00:00:00.000Z', TS, TS)
  })

  it('blocks over-capacity bookings and over-refunding at the database layer', () => {
    const { sqlite } = setup()

    sqlite.query(
      `INSERT INTO refunds (id, organization_id, sale_id, payment_id, recorded_by_user_id, amount_minor, currency, reason, refunded_at, idempotency_key, request_fingerprint, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run('ref-1', 'org-1', 'sale-1', 'pay-1', 'user-1', 6000, 'MYR', 'Part 1', TS, 'r1', 'fp1', TS, TS)

    expect(() => {
      sqlite.query(
        `INSERT INTO refunds (id, organization_id, sale_id, payment_id, recorded_by_user_id, amount_minor, currency, reason, refunded_at, idempotency_key, request_fingerprint, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run('ref-2', 'org-1', 'sale-1', 'pay-1', 'user-1', 5000, 'MYR', 'Too much', TS, 'r2', 'fp2', TS, TS)
    }).toThrow('refund_exceeds_payment')

    sqlite.query(
      `INSERT INTO programs (id, organization_id, location_id, name, kind, capacity, duration_minutes, published, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run('prog-1', 'org-1', 'loc-1', 'Small Class', 'group_class', 1, 60, 1, TS, TS)

    sqlite.query(
      `INSERT INTO occurrences (id, organization_id, program_id, starts_at, ends_at, capacity, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run('occ-1', 'org-1', 'prog-1', '2026-12-15T01:00:00.000Z', '2026-12-15T02:00:00.000Z', 1, TS, TS)

    sqlite.query(
      `INSERT INTO checkouts (id, organization_id, member_id, price_id, occurrence_id, amount_minor, currency, provider, provider_reference, status, expires_at, idempotency_key, request_fingerprint, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run('chk-1', 'org-1', 'mem-1', 'price-1', 'occ-1', 10000, 'MYR', 'test', 'ref-1', 'open', '2026-12-10T00:00:00.000Z', 'chk-idk-1', 'fp-1', TS, TS)

    sqlite.query(
      `INSERT INTO bookings (id, organization_id, holder_member_id, occurrence_id, checkout_id, held_until, guest_name, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run('book-1', 'org-1', 'mem-1', 'occ-1', 'chk-1', '2026-12-10T00:00:00.000Z', 'Guest 1', '2026-12-01T00:00:00.000Z', TS)

    expect(() => {
      sqlite.query(
        `INSERT INTO bookings (id, organization_id, holder_member_id, occurrence_id, checkout_id, held_until, guest_name, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run('book-2', 'org-1', 'mem-1', 'occ-1', 'chk-1', '2026-12-10T00:00:00.000Z', 'Guest 2', '2026-12-02T00:00:00.000Z', TS)
    }).toThrow('occurrence_full')

    sqlite.query(
      `INSERT INTO bookings (id, organization_id, holder_member_id, occurrence_id, checkout_id, held_until, guest_name, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run('book-after-expiry', 'org-1', 'mem-1', 'occ-1', 'chk-1', '2026-12-12T00:00:00.000Z', 'Guest 2', '2026-12-11T00:00:00.000Z', '2026-12-11T00:00:00.000Z')

    expect(() => {
      sqlite.query(
        `UPDATE bookings SET held_until = '2026-12-12T00:00:00.000Z', updated_at = '2026-12-11T01:00:00.000Z' WHERE id = 'book-1'`,
      ).run()
    }).toThrow('occurrence_full')
  })
})
