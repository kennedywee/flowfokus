import { Database } from 'bun:sqlite'
import { expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const migration = (name: string) => readFileSync(resolve(import.meta.dirname, `../../migrations/directory/${name}.sql`), 'utf8')

it('copies the state of the old site feature to its new key', () => {
  const db = new Database(':memory:')
  db.exec(migration('0000_initial'))
  db.exec(`
    INSERT INTO organizations (id, name, slug, currency, created_at, updated_at) VALUES
      ('one', 'One', 'one', 'MYR', 'then', 'then'), ('two', 'Two', 'two', 'MYR', 'then', 'then');
    INSERT INTO features (id, organization_id, key, state, enabled, created_at, updated_at) VALUES
      ('a', 'one', 'gym_site', 'on', 0, 'then', 'then'),
      ('b', 'two', 'gym_site', 'labs', 1, 'then', 'then'),
      ('c', 'two', 'apps', 'on', 0, 'then', 'then');
  `)
  db.exec(migration('0001_site_feature'))
  const rows = db.query("SELECT id, organization_id, state, enabled FROM features WHERE key = 'site' ORDER BY organization_id").all()
  expect(rows).toEqual([
    { id: expect.stringMatching(/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/), organization_id: 'one', state: 'on', enabled: 0 },
    { id: expect.any(String), organization_id: 'two', state: 'labs', enabled: 1 },
  ])
  expect(db.query("SELECT count(*) AS n FROM features WHERE key = 'gym_site'").get()).toEqual({ n: 2 })
  db.close()
})
