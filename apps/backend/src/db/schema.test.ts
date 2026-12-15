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

function insertOrganization(sqlite: Database, id: string) {
  insert(sqlite, 'organizations', {
    id,
    name: `Gym ${id}`,
    slug: id,
    timezone: 'UTC',
    currency: 'MYR',
    published: 1,
    created_at: TS,
    updated_at: TS,
  })
}

function member(id: string, email: string) {
  return { id, organization_id: 'org-1', name: 'Alex', email, created_at: TS, updated_at: TS }
}

describe('D1 schema', () => {
  const dbs: TestD1[] = []

  function setup() {
    const testDb = createTestD1()
    dbs.push(testDb)
    insertOrganization(testDb.sqlite, 'org-1')
    return testDb
  }

  afterEach(() => {
    while (dbs.length > 0) {
      dbs.pop()?.close()
    }
  })

  it('rejects a link to a record that does not exist', () => {
    const { sqlite } = setup()

    expect(() =>
      insert(sqlite, 'programs', {
        id: 'prog-1',
        organization_id: 'org-1',
        location_id: 'missing',
        name: 'Open Mat',
        kind: 'group_class',
        capacity: 10,
        duration_minutes: 60,
        published: 1,
        created_at: TS,
        updated_at: TS,
      }),
    ).toThrow('FOREIGN KEY constraint failed')
  })

  it('keeps member emails unique per organization, ignoring case', () => {
    const { sqlite } = setup()
    insertOrganization(sqlite, 'org-2')
    insert(sqlite, 'members', member('mem-1', 'Alex@Example.com'))

    expect(() => insert(sqlite, 'members', member('mem-2', 'alex@example.com'))).toThrow('UNIQUE constraint failed')
    insert(sqlite, 'members', { ...member('mem-3', 'alex@example.com'), organization_id: 'org-2' })
  })
})
