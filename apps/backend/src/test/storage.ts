import { Database, type SQLQueryBindings } from 'bun:sqlite'

// WHY: Durable Objects and D1 refuse a query with more bound values than this.
export const MAX_BOUND_VALUES = 100

export interface TestStorage {
  sqlite: Database
  storage: DurableObjectStorage
  alarm: () => number | null
}

export function createTestStorage(sqlite = new Database(':memory:')): TestStorage {
  sqlite.exec('PRAGMA foreign_keys = ON;')
  // WHY: SQLite on macOS turns this on. Durable Objects do not, so a rename there updates foreign keys.
  sqlite.exec('PRAGMA legacy_alter_table = OFF;')
  let depth = 0
  let alarm: number | null = null

  const cursor = (rows: Record<string, unknown>[], values: unknown[][]) => {
    let position = 0
    return {
      toArray: () => rows,
      raw: () => ({ toArray: () => values }),
      next: () => (position < rows.length ? { done: false, value: rows[position++] } : { done: true }),
    }
  }

  const exec = (query: string, ...params: SQLQueryBindings[]) => {
    if (params.length > MAX_BOUND_VALUES) throw new Error(`too many SQL variables: ${params.length}`)
    if (params.length === 0 && /;\s*\S/.test(query)) {
      sqlite.exec(query)
      return cursor([], [])
    }
    const statement = sqlite.prepare(query)
    const bound = params.map((param) => (param instanceof ArrayBuffer ? new Uint8Array(param) : param)) as SQLQueryBindings[]
    const values = (statement.values(...bound) ?? []) as unknown[][]
    const columns = statement.columnNames
    return cursor(
      values.map((row) => Object.fromEntries(columns.map((column, i) => [column, row[i]]))),
      values,
    )
  }

  const transactionSync = <T>(run: () => T): T => {
    const savepoint = `sync_${depth}`
    depth += 1
    sqlite.exec(`SAVEPOINT ${savepoint}`)
    try {
      const result = run()
      sqlite.exec(`RELEASE ${savepoint}`)
      return result
    } catch (error) {
      sqlite.exec(`ROLLBACK TO ${savepoint}`)
      sqlite.exec(`RELEASE ${savepoint}`)
      throw error
    } finally {
      depth -= 1
    }
  }

  const transaction = async <T>(run: () => Promise<T>): Promise<T> => {
    sqlite.exec('BEGIN')
    try {
      const result = await run()
      sqlite.exec('COMMIT')
      return result
    } catch (error) {
      sqlite.exec('ROLLBACK')
      throw error
    }
  }

  const storage = {
    sql: { exec },
    transactionSync,
    transaction,
    getAlarm: () => Promise.resolve(alarm),
    setAlarm: (time: number | Date) => {
      alarm = Number(time)
      return Promise.resolve()
    },
    deleteAlarm: () => {
      alarm = null
      return Promise.resolve()
    },
  } as unknown as DurableObjectStorage

  return {
    sqlite,
    storage,
    alarm: () => alarm,
  }
}
