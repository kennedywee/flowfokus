import { Database, type SQLQueryBindings } from 'bun:sqlite'
import { readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const MIGRATIONS_DIR = resolve(import.meta.dirname, '../../migrations/directory')
const MAX_D1_BOUND_PARAMETERS = 100

interface BoundStatement {
  query: string
  params: SQLQueryBindings[]
}

function toMeta(changes: number, lastRowId: number): D1Meta & Record<string, unknown> {
  return {
    duration: 0,
    size_after: 0,
    rows_read: 0,
    rows_written: changes,
    last_row_id: lastRowId,
    changed_db: changes > 0,
    changes,
  }
}

function createPreparedStatement(
  sqlite: Database,
  query: string,
  params: SQLQueryBindings[] = [],
  onQuery?: () => void,
): D1PreparedStatement {
  const executeAll = <T = Record<string, unknown>>(): D1Result<T> => {
    onQuery?.()
    const stmt = sqlite.query(query)
    const results = stmt.all(...params) as T[]
    return {
      results,
      success: true,
      meta: toMeta(0, 0),
    }
  }

  const executeRun = (): D1Result => {
    onQuery?.()
    const stmt = sqlite.query(query)
    const info = stmt.run(...params)
    return {
      results: [],
      success: true,
      meta: toMeta(info.changes, Number(info.lastInsertRowid)),
    }
  }

  const prepared = {
    __bound: { query, params } satisfies BoundStatement,
    bind(...values: unknown[]): D1PreparedStatement {
      if (values.length > MAX_D1_BOUND_PARAMETERS) {
        throw new Error(`D1_ERROR: too many SQL variables (got ${values.length}, max ${MAX_D1_BOUND_PARAMETERS})`)
      }
      return createPreparedStatement(sqlite, query, values as SQLQueryBindings[], onQuery)
    },
    first<T = unknown>(colName?: string): Promise<T | null> {
      onQuery?.()
      const stmt = sqlite.query(query)
      const row = stmt.get(...params) as Record<string, unknown> | null
      if (!row) return Promise.resolve(null)
      if (colName !== undefined) {
        return Promise.resolve((row[colName] ?? null) as T | null)
      }
      return Promise.resolve(row as T)
    },
    run<T = Record<string, unknown>>(): Promise<D1Result<T>> {
      return Promise.resolve(executeRun() as D1Result<T>)
    },
    all<T = Record<string, unknown>>(): Promise<D1Result<T>> {
      return Promise.resolve(executeAll<T>())
    },
    raw<T = unknown[]>(options?: { columnNames?: boolean }): Promise<T[]> {
      onQuery?.()
      const stmt = sqlite.query(query)
      const values = stmt.values(...params) as unknown[][]
      if (options?.columnNames) {
        return Promise.resolve([stmt.columnNames, ...values] as T[])
      }
      return Promise.resolve(values as T[])
    },
  }

  return prepared as unknown as D1PreparedStatement
}

export interface TestD1 {
  sqlite: Database
  d1: D1Database
  stats: { queries: number; batches: number }
  close: () => void
}

export function createTestD1(): TestD1 {
  const sqlite = new Database(':memory:')
  sqlite.exec('PRAGMA foreign_keys = ON;')
  const migrationFiles = readdirSync(MIGRATIONS_DIR)
    .filter((file) => file.endsWith('.sql'))
    .sort()
  for (const file of migrationFiles) {
    sqlite.exec(readFileSync(resolve(MIGRATIONS_DIR, file), 'utf8'))
  }

  const stats = { queries: 0, batches: 0 }
  const onQuery = () => {
    stats.queries += 1
  }

  const d1 = {
    prepare(query: string): D1PreparedStatement {
      return createPreparedStatement(sqlite, query, [], onQuery)
    },
    batch<T = unknown>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]> {
      stats.batches += 1
      const runBatch = sqlite.transaction(() => {
        const results: D1Result<T>[] = []
        for (const stmt of statements) {
          const bound = (stmt as unknown as { __bound: BoundStatement }).__bound
          const compiled = sqlite.query(bound.query)
          const trimmed = bound.query.trim().toUpperCase()
          if (trimmed.startsWith('SELECT') || trimmed.includes('RETURNING')) {
            const rows = compiled.all(...bound.params) as T[]
            results.push({ results: rows, success: true, meta: toMeta(0, 0) })
          } else {
            const info = compiled.run(...bound.params)
            results.push({
              results: [],
              success: true,
              meta: toMeta(info.changes, Number(info.lastInsertRowid)),
            })
          }
        }
        return results
      })
      return Promise.resolve(runBatch())
    },
    exec(query: string): Promise<D1ExecResult> {
      sqlite.exec(query)
      return Promise.resolve({ count: 1, duration: 0 })
    },
    withSession(): D1DatabaseSession {
      throw new Error('withSession is not implemented in test harness')
    },
    dump(): Promise<ArrayBuffer> {
      throw new Error('dump is not implemented in test harness')
    },
  } as unknown as D1Database

  return {
    sqlite,
    d1,
    stats,
    close: () => sqlite.close(),
  }
}
