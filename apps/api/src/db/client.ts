import { drizzle, type DrizzleD1Database } from 'drizzle-orm/d1'
import { Context, Effect, Layer, Schema } from 'effect'
import * as schema from './schema.ts'

export type AppDb = DrizzleD1Database<typeof schema>

export class DatabaseError extends Schema.TaggedError<DatabaseError>()('DatabaseError', {
  cause: Schema.Defect(),
}) {}

export class Database extends Context.Service<
  Database,
  {
    readonly db: AppDb
    query<A>(run: (db: AppDb) => Promise<A>): Effect.Effect<A, DatabaseError>
    readonly ping: Effect.Effect<void, DatabaseError>
  }
>()('flowfokus/api/Database') {
  static layer(d1: D1Database): Layer.Layer<Database> {
    const db = drizzle(d1, { schema })
    const query = Effect.fnUntraced(function* <A>(run: (client: AppDb) => Promise<A>) {
      return yield* Effect.tryPromise({
        try: () => run(db),
        catch: (cause) => new DatabaseError({ cause }),
      })
    })
    const ping = Effect.tryPromise({
      try: () => d1.prepare('SELECT 1').first(),
      catch: (cause) => new DatabaseError({ cause }),
    }).pipe(Effect.asVoid, Effect.withSpan('Database.ping'))

    return Layer.succeed(Database, Database.of({ db, query, ping }))
  }
}
