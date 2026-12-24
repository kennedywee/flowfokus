import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { loadOrganizationMigrations } from '../../test/platform.ts'
import { createTestStorage } from '../../test/storage.ts'
import { applyMigrations, MigrationError, type OrganizationMigrations, pendingMigrations, schemaStatus } from './migrator.ts'

const OPTIONS = { nowIso: '2026-12-14T04:00:00.000Z', restorePoint: null }

const source = (...statements: string[]): OrganizationMigrations => ({
  journal: { entries: statements.map((_, idx) => ({ idx, tag: `000${idx}_step` })) },
  migrations: Object.fromEntries(statements.map((sql, idx) => [`m000${idx}`, sql])),
})

const CREATE = `
  CREATE TABLE coaches (id TEXT PRIMARY KEY, name TEXT NOT NULL);
  CREATE TABLE notes (id TEXT PRIMARY KEY, coach_id TEXT NOT NULL REFERENCES coaches (id), body TEXT NOT NULL);
`
const rebuildCoaches = (reload: string) => `
  CREATE TABLE old_coaches AS SELECT * FROM coaches;
  DROP TABLE coaches;
  CREATE TABLE coaches (id TEXT PRIMARY KEY, name TEXT NOT NULL, pinned INTEGER NOT NULL DEFAULT 0);
  ${reload}
  DROP TABLE old_coaches;
`
const REBUILD = rebuildCoaches('INSERT INTO coaches (id, name) SELECT id, name FROM old_coaches;')
const LOSE_ROWS = rebuildCoaches('')

function objectWithNotes() {
  const { sqlite, storage } = createTestStorage()
  applyMigrations(storage, source(CREATE), OPTIONS)
  sqlite.exec("INSERT INTO coaches VALUES ('c1', 'Aina'); INSERT INTO notes VALUES ('n1', 'c1', 'Bring wraps')")
  return { sqlite, storage }
}

describe('organization migrations', () => {
  it('builds the current schema from an empty object', () => {
    const { sqlite, storage } = createTestStorage()
    const migrations = loadOrganizationMigrations()
    pendingMigrations(storage, migrations)
    expect(schemaStatus(storage)).toEqual({ version: null, restore_point: null })
    applyMigrations(storage, migrations, OPTIONS)
    expect(pendingMigrations(storage, migrations)).toEqual([])
    expect(schemaStatus(storage).version).toBe(migrations.journal.entries.at(-1)!.tag)
    expect(sqlite.query('PRAGMA foreign_key_check').all()).toEqual([])
  })

  it('runs every later migration on an object that already has records', () => {
    const { sqlite, storage } = createTestStorage()
    const migrations = loadOrganizationMigrations()
    const [first] = migrations.journal.entries
    applyMigrations(storage, { ...migrations, journal: { entries: [first!] } }, OPTIONS)
    sqlite.exec(readFileSync(resolve(import.meta.dirname, '../../../seeds/organizations/chainsaw.sql'), 'utf8'))
    const members = () => sqlite.query('SELECT id, name FROM members').all()
    const before = members()
    applyMigrations(storage, migrations, OPTIONS)
    expect(members()).toEqual(before)
  })

  it('keeps forms, metaobjects, custom fields, and their events when the tables get new names', () => {
    const { sqlite, storage } = createTestStorage()
    const migrations = loadOrganizationMigrations()
    const until = (idx: number) => ({ ...migrations, journal: { entries: migrations.journal.entries.filter((entry) => entry.idx <= idx) } })
    applyMigrations(storage, until(12), OPTIONS)
    sqlite.exec(`
      INSERT INTO object_definitions (id, organization_id, purpose, type, name, fields, created_at, updated_at) VALUES
        ('waiver', 'org', 'form', 'form-1', 'Waiver', '[]', 'then', 'then'),
        ('locker', 'org', 'object', 'locker', 'Locker', '[]', 'then', 'then'),
        ('belt', 'org', 'screen', 'screen-member', 'Member', '[]', 'then', 'then');
      INSERT INTO object_records (id, organization_id, definition_id, name, fields, "values", created_at) VALUES ('answer', 'org', 'waiver', 'Waiver', '[]', '{}', 'then');
      INSERT INTO object_links (id, organization_id, record_id, target_type, target_id, created_at) VALUES ('link', 'org', 'answer', 'member', 'aina', 'then');
      INSERT INTO events (id, organization_id, type, subject_id, actor_type, group_id, payload, occurred_at) VALUES
        ('added', 'org', 'entry.created', 'a1', 'staff', 'g1', '{"object_id":"locker","object_type":"locker","app_id":"app"}', 'then'),
        ('paid', 'org', 'sale.paid', 's1', 'staff', 'g2', '{"member_id":"aina"}', 'then');
    `)
    applyMigrations(storage, until(13), OPTIONS)
    expect(sqlite.query('SELECT id, kind FROM metaobject_definitions ORDER BY id').all()).toEqual([
      { id: 'belt', kind: 'custom_fields' },
      { id: 'locker', kind: 'custom' },
      { id: 'waiver', kind: 'form' },
    ])
    expect(sqlite.query('SELECT entry_id, target_id FROM metaobject_links').all()).toEqual([{ entry_id: 'answer', target_id: 'aina' }])
    const payloads = sqlite.query('SELECT payload FROM events ORDER BY sequence').all() as { payload: string }[]
    expect(payloads.map(({ payload }) => JSON.parse(payload) as unknown)).toEqual([
      { app_id: 'app', metaobject_id: 'locker', metaobject_type: 'locker' },
      { member_id: 'aina' },
    ])
  })

  it('moves the automations of apps and their history into the automation tables', () => {
    const { sqlite, storage } = createTestStorage()
    const migrations = loadOrganizationMigrations()
    const until = (idx: number) => ({ ...migrations, journal: { entries: migrations.journal.entries.filter((entry) => entry.idx <= idx) } })
    applyMigrations(storage, until(13), OPTIONS)
    const release = { id: 'release', start: { kind: 'date', field: 'until', days: 1 }, action: 'release' }
    const intake = { id: 'intake', start: { kind: 'booking.confirmed', first: true }, adds: [{ field: 'member', from: 'member' }] }
    sqlite.exec(`
      INSERT INTO apps (id, organization_id, slug, created_at, updated_at) VALUES ('app', 'org', 'lockers', 'then', 'then');
      INSERT INTO metaobject_definitions (id, organization_id, app_id, kind, type, name, fields, automations, created_at, updated_at) VALUES
        ('locker', 'org', 'app', 'custom', 'locker', 'Locker', '[]', '${JSON.stringify([release, intake])}', 'then', 'then');
      INSERT INTO metaobject_entries (id, organization_id, definition_id, name, fields, "values", created_at) VALUES ('a1', 'org', 'locker', 'Locker', '[]', '{}', 'then');
      INSERT INTO automation_runs (id, organization_id, definition_id, entry_id, automation_id, label, due_on, error, ran_at) VALUES
        ('dated', 'org', 'locker', 'a1', 'release', 'Release after Until', '2026-12-01', NULL, '2026-12-01'),
        ('failed', 'org', 'locker', 'a1', 'release', 'Release after Until', NULL, 'Notes is needed.', '2026-12-02'),
        ('gone', 'org', 'locker', 'a1', 'removed', 'Close when an entry is added', NULL, NULL, '2026-11-01');
    `)
    applyMigrations(storage, until(14), OPTIONS)
    const moved = sqlite
      .query('SELECT key, position, trigger, archived_at, status, graph FROM automations JOIN automation_versions v ON v.automation_id = automations.id ORDER BY key')
      .all() as { graph: string }[]
    const read: unknown[] = moved.map((row) => ({ ...row, graph: JSON.parse(row.graph) as unknown }))
    expect(read).toEqual([
      {
        key: 'intake',
        position: 1,
        trigger: 'booking.confirmed',
        archived_at: null,
        status: 'live',
        graph: {
          nodes: [
            { id: 'start', kind: 'trigger', settings: { first: true, type: 'booking.confirmed' } },
            { id: 'step', kind: 'add_entry', settings: { adds: intake.adds } },
          ],
          edges: [{ from: 'start', to: 'step' }],
        },
      },
      {
        key: 'release',
        position: 0,
        trigger: 'entry.date',
        archived_at: null,
        status: 'live',
        graph: {
          nodes: [
            { id: 'start', kind: 'trigger', settings: { field: 'until', days: 1, type: 'entry.date' } },
            { id: 'step', kind: 'run_action', settings: { action: 'release' } },
          ],
          edges: [{ from: 'start', to: 'step' }],
        },
      },
      { key: 'removed', position: 0, trigger: null, archived_at: '2026-11-01', status: 'past', graph: { nodes: [], edges: [] } },
    ])
    expect(
      sqlite.query('SELECT r.id, a.key, r.subject_id, r.entry_id, r.run_key, r.status, r.error FROM automation_runs r JOIN automations a ON a.id = r.automation_id ORDER BY r.id').all(),
    ).toEqual([
      { id: 'dated', key: 'release', subject_id: 'a1', entry_id: 'a1', run_key: '2026-12-01', status: 'done', error: null },
      { id: 'failed', key: 'release', subject_id: 'a1', entry_id: 'a1', run_key: 'failed', status: 'failed', error: 'Notes is needed.' },
      { id: 'gone', key: 'removed', subject_id: 'a1', entry_id: 'a1', run_key: 'gone', status: 'done', error: null },
    ])
    expect(sqlite.query('PRAGMA foreign_key_check').all()).toEqual([])
  })

  it('rebuilds a table that other records point to and keeps its rows', () => {
    const { sqlite, storage } = objectWithNotes()
    applyMigrations(storage, source(CREATE, REBUILD), { ...OPTIONS, restorePoint: 'bookmark-1' })
    expect(sqlite.query('SELECT * FROM coaches').all()).toEqual([{ id: 'c1', name: 'Aina', pinned: 0 }])
    expect(schemaStatus(storage)).toEqual({ version: '0001_step', restore_point: 'bookmark-1' })
  })

  it.each([
    ['breaks', `${REBUILD} INSERT INTO missing VALUES (1);`, /0001_step.*missing/],
    ['loses rows that others point to', LOSE_ROWS, /0001_step.*rows in notes lost their coaches/],
  ])('names a migration that %s and leaves the object as it was', (_, statements, message) => {
    const { sqlite, storage } = objectWithNotes()
    expect(() => applyMigrations(storage, source(CREATE, statements), OPTIONS)).toThrow(MigrationError)
    expect(() => applyMigrations(storage, source(CREATE, statements), OPTIONS)).toThrow(message)
    expect(sqlite.query('SELECT * FROM coaches').all()).toEqual([{ id: 'c1', name: 'Aina' }])
    expect(schemaStatus(storage).version).toBe('0000_step')
  })
})
