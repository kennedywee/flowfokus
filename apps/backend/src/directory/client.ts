import type { BatchItem } from 'drizzle-orm/batch'
import { drizzle, type DrizzleD1Database } from 'drizzle-orm/d1'
import { Context, Effect, Layer, Schema } from 'effect'
import * as schema from './schema.ts'

type DirectoryDb = DrizzleD1Database<typeof schema>

export class DirectoryError extends Schema.TaggedError<DirectoryError>()('DirectoryError', {
  cause: Schema.Defect(),
}) {}

export class Directory extends Context.Service<
  Directory,
  {
    query<A>(run: (db: DirectoryDb) => Promise<A>): Effect.Effect<A, DirectoryError>
    batch(build: (db: DirectoryDb) => readonly BatchItem<'sqlite'>[]): Effect.Effect<void, DirectoryError>
    readonly ping: Effect.Effect<void, DirectoryError>
  }
>()('flowfokus/backend/Directory') {
  static layer(d1: D1Database): Layer.Layer<Directory> {
    const db = drizzle(d1, { schema })
    const attempt = <A>(run: () => Promise<A>) =>
      Effect.tryPromise({ try: run, catch: (cause) => new DirectoryError({ cause }) })

    return Layer.succeed(
      Directory,
      Directory.of({
        query: (run) => attempt(() => run(db)),
        batch: Effect.fnUntraced(function* (build) {
          const [first, ...rest] = build(db)
          if (first) yield* attempt(() => db.batch([first, ...rest]))
        }),
        ping: attempt(() => d1.prepare('SELECT 1').first()).pipe(Effect.asVoid, Effect.withSpan('Directory.ping')),
      }),
    )
  }
}
