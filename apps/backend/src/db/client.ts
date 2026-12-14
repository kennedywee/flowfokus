import type { BatchItem } from 'drizzle-orm/batch'
import { drizzle, type DrizzleD1Database } from 'drizzle-orm/d1'
import { Context, Effect, Layer, Predicate, Schema } from 'effect'
import * as schema from './schema.ts'

export type AppDb = DrizzleD1Database<typeof schema>
export type AppBatchItem = BatchItem<'sqlite'>
export type BatchWrites = (db: AppDb) => AppBatchItem[]

export class DatabaseError extends Schema.TaggedError<DatabaseError>()('DatabaseError', {
  cause: Schema.Defect(),
}) {}

export class Database extends Context.Service<
  Database,
  {
    readonly db: AppDb
    query<A>(run: (db: AppDb) => Promise<A>): Effect.Effect<A, DatabaseError>
    batch(build: (db: AppDb) => readonly AppBatchItem[]): Effect.Effect<void, DatabaseError>
    readonly ping: Effect.Effect<void, DatabaseError>
  }
>()('flowfokus/backend/Database') {
  static layer(d1: D1Database): Layer.Layer<Database> {
    const db = drizzle(d1, { schema })
    const query = Effect.fnUntraced(function* <A>(run: (client: AppDb) => Promise<A>) {
      return yield* Effect.tryPromise({
        try: () => run(db),
        catch: (cause) => new DatabaseError({ cause }),
      })
    })
    const batch = Effect.fnUntraced(function* (build: (client: AppDb) => readonly AppBatchItem[]) {
      const [first, ...rest] = build(db)
      if (!first) return
      yield* Effect.tryPromise({
        try: () => db.batch([first, ...rest]),
        catch: (cause) => new DatabaseError({ cause }),
      })
    })
    const ping = Effect.tryPromise({
      try: () => d1.prepare('SELECT 1').first(),
      catch: (cause) => new DatabaseError({ cause }),
    }).pipe(Effect.asVoid, Effect.withSpan('Database.ping'))

    return Layer.succeed(Database, Database.of({ db, query, batch, ping }))
  }
}

function causeMentions(cause: unknown, marker: string, depth = 0): boolean {
  if (depth > 5 || !Predicate.isObject(cause)) return false
  if ('message' in cause && Predicate.isString(cause.message) && cause.message.includes(marker)) return true
  return 'cause' in cause && causeMentions(cause.cause, marker, depth + 1)
}

export const guardViolated =
  (marker: string) =>
  (error: unknown): error is DatabaseError =>
    error instanceof DatabaseError && causeMentions(error.cause, marker)

export const mapGuardError =
  <E2>(marker: string, onGuard: () => E2) =>
  <A, E, R>(self: Effect.Effect<A, E, R>): Effect.Effect<A, E | E2, R> =>
    self.pipe(
      Effect.catchIf(
        (error): error is E & DatabaseError => guardViolated(marker)(error),
        () => Effect.fail(onGuard()),
      ),
    )
