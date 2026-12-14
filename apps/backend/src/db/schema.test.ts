import { afterEach, describe, expect, it } from 'bun:test'
import { createTestD1, type TestD1 } from '../test/d1.ts'

const TS = '2026-12-01T00:00:00.000Z'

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
})
