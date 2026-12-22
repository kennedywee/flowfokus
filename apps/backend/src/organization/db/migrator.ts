export interface OrganizationMigrations {
  journal: { entries: readonly { idx: number; tag: string }[] }
  migrations: Readonly<Record<string, string>>
}

export class MigrationError extends Error {
  constructor(tag: string, cause: unknown) {
    super(`Migration ${tag} failed: ${cause instanceof Error ? cause.message : String(cause)}`, { cause })
    this.name = 'MigrationError'
  }
}

export function pendingMigrations(storage: DurableObjectStorage, { journal }: OrganizationMigrations) {
  storage.sql.exec(
    'CREATE TABLE IF NOT EXISTS schema_migrations (tag TEXT PRIMARY KEY NOT NULL, applied_at TEXT NOT NULL, restore_point TEXT)',
  )
  const applied = new Set(
    storage.sql.exec<{ tag: string }>('SELECT tag FROM schema_migrations').toArray().map((row) => row.tag),
  )
  return journal.entries.filter((entry) => !applied.has(entry.tag)).sort((a, b) => a.idx - b.idx)
}

export function applyMigrations(
  storage: DurableObjectStorage,
  source: OrganizationMigrations,
  options: { nowIso: string; restorePoint: string | null },
): void {
  for (const { idx, tag } of pendingMigrations(storage, source)) {
    const statements = source.migrations[`m${String(idx).padStart(4, '0')}`]
    if (statements === undefined) throw new MigrationError(tag, 'its SQL file is missing')
    try {
      storage.transactionSync(() => {
        // WHY: A migration that rebuilds a parent table drops it while child rows still point to it.
        storage.sql.exec('PRAGMA defer_foreign_keys = ON')
        storage.sql.exec(statements)
        const [orphan] = storage.sql.exec<{ table: string; parent: string }>('PRAGMA foreign_key_check').toArray()
        if (orphan) throw new Error(`rows in ${orphan.table} lost their ${orphan.parent}`)
        storage.sql.exec(
          'INSERT INTO schema_migrations (tag, applied_at, restore_point) VALUES (?, ?, ?)',
          tag,
          options.nowIso,
          options.restorePoint,
        )
      })
    } catch (cause) {
      throw new MigrationError(tag, cause)
    }
  }
}

export interface SchemaStatus {
  version: string | null
  restore_point: string | null
}

export function schemaStatus(storage: DurableObjectStorage): SchemaStatus {
  const [latest] = storage.sql
    .exec<{ tag: string; restore_point: string | null }>(
      'SELECT tag, restore_point FROM schema_migrations ORDER BY tag DESC LIMIT 1',
    )
    .toArray()
  return { version: latest?.tag ?? null, restore_point: latest?.restore_point ?? null }
}
