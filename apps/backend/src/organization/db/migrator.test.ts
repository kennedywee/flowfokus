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

  it('renames the app tables and keeps their rows and links', () => {
    const { sqlite, storage } = createTestStorage()
    const migrations = loadOrganizationMigrations()
    const { entries } = migrations.journal
    const rename = entries.findIndex(({ tag }) => tag === '0006_rename_apps')
    applyMigrations(storage, { ...migrations, journal: { entries: entries.slice(0, rename) } }, OPTIONS)
    sqlite.exec(`
      INSERT INTO gym_apps VALUES ('a1', 'o1', 'lockers', 3, NULL, 'now', 'now');
      INSERT INTO gym_app_versions VALUES ('v1', 'o1', 'a1', 1, 'live', 'staff', '{}', NULL, 'u1', 'u1', 'now', 'now', 'now');
      INSERT INTO object_definitions (id, organization_id, app_id, type, name, fields, created_at, updated_at)
        VALUES ('d1', 'o1', 'a1', 'locker', 'Locker', '[]', 'now', 'now');
      INSERT INTO object_records (id, organization_id, definition_id, name, fields, "values", created_at)
        VALUES ('r1', 'o1', 'd1', 'Locker', '[]', '{}', 'now');
    `)
    applyMigrations(storage, migrations, OPTIONS)
    const joined = `SELECT a.revision, v.number, r.id FROM apps a JOIN app_versions v ON v.app_id = a.id
      JOIN object_definitions d ON d.app_id = a.id JOIN object_records r ON r.definition_id = d.id`
    expect(sqlite.query(joined).all()).toEqual([{ revision: 3, number: 1, id: 'r1' }])
    expect(sqlite.query('PRAGMA foreign_key_check').all()).toEqual([])
    expect(sqlite.query("SELECT name FROM sqlite_master WHERE sql LIKE '%gym_app%'").all()).toEqual([])
    expect(() => sqlite.exec("UPDATE object_definitions SET app_id = 'gone'")).toThrow('FOREIGN KEY')
  })

  it('keeps out only the members that staff unlinked before sign-in blocks existed', () => {
    const { sqlite, storage } = createTestStorage()
    const migrations = loadOrganizationMigrations()
    const { entries } = migrations.journal
    const block = entries.findIndex(({ tag }) => tag === '0009_member_sign_in_block')
    applyMigrations(storage, { ...migrations, journal: { entries: entries.slice(0, block) } }, OPTIONS)
    sqlite.exec(`
      INSERT INTO members (id, organization_id, user_id, name, email, created_at, updated_at) VALUES
        ('unlinked', 'o1', NULL, 'A', 'a@example.test', 'now', 'later'), ('linked', 'o1', 'u2', 'B', 'b@example.test', 'now', 'later'),
        ('open code', 'o1', NULL, 'C', 'c@example.test', 'now', 'later'), ('never', 'o1', NULL, 'D', 'd@example.test', 'now', 'later');
      INSERT INTO member_link_codes (id, organization_id, member_id, created_by_user_id, code_digest, expires_at, used_at, created_at, updated_at) VALUES
        ('1', 'o1', 'unlinked', 's', 'x1', 'now', 'now', 'now', 'now'), ('2', 'o1', 'linked', 's', 'x2', 'now', 'now', 'now', 'now'),
        ('3', 'o1', 'open code', 's', 'x3', 'now', NULL, 'now', 'now');
    `)
    applyMigrations(storage, migrations, OPTIONS)
    const blocked = sqlite.query('SELECT id, sign_in_blocked_at AS since FROM members WHERE sign_in_blocked_at IS NOT NULL').all()
    expect(blocked).toEqual([{ id: 'unlinked', since: 'later' }])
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
