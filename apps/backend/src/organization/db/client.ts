import { drizzle, type DrizzleSqliteDODatabase } from 'drizzle-orm/durable-sqlite'
import { Cause, Context, Effect, Exit, Layer, Schema } from 'effect'
import * as schema from './schema.ts'

export type AppDb = DrizzleSqliteDODatabase<typeof schema>

interface SyncStatement<A> {
  prepare(): { execute(): { sync(): A } }
}

export type AppBatchItem = SyncStatement<unknown>
export type BatchWrites = (db: AppDb) => AppBatchItem[]

export class DatabaseError extends Schema.TaggedError<DatabaseError>()('DatabaseError', {
  cause: Schema.Defect(),
}) {}

const execute = <A>(statement: SyncStatement<A>): A => statement.prepare().execute().sync()

function runInTransaction<A, E>(storage: DurableObjectStorage, effect: Effect.Effect<A, E>): Exit.Exit<A, E> {
  let exit: Exit.Exit<A, E> | undefined
  try {
    storage.transactionSync(() => {
      exit = Effect.runSyncExit(effect)
      if (Exit.isFailure(exit)) throw new Error('Roll back the transaction.')
    })
  } catch (cause) {
    if (!exit || Exit.isSuccess(exit)) throw cause
  }
  if (!exit) throw new Error('The transaction did not run.')
  return exit
}

function interruptSuspendedFiber(cause: Cause.Cause<unknown>): void {
  for (const reason of cause.reasons) {
    if (Cause.isDieReason(reason) && Cause.isAsyncFiberError(reason.defect)) {
      reason.defect.fiber.interruptUnsafe()
    }
  }
}

// WHY: Nested transactions are one save, so everything they record shares the ID of the outermost one.
export const TransactionId = Context.Reference<string | null>('flowfokus/backend/TransactionId', { defaultValue: () => null })

export class Database extends Context.Service<
  Database,
  {
    query<A>(run: (db: AppDb) => SyncStatement<A>): Effect.Effect<A, DatabaseError>
    batch(build: BatchWrites): Effect.Effect<void, DatabaseError>
    transact<A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E | DatabaseError, R>
  }
>()('flowfokus/backend/Database') {
  static layer(storage: DurableObjectStorage): Layer.Layer<Database> {
    const db = drizzle(storage, { schema })
    const attempt = <A>(run: () => A) => Effect.try({ try: run, catch: (cause) => new DatabaseError({ cause }) })

    return Layer.succeed(
      Database,
      Database.of({
        query: (run) => attempt(() => execute(run(db))),
        batch: (build) => attempt(() => storage.transactionSync(() => build(db).forEach(execute))),
        transact: Effect.fnUntraced(function* <A, E, R>(effect: Effect.Effect<A, E, R>) {
          const context = yield* Effect.context<R>()
          const id = (yield* TransactionId) ?? crypto.randomUUID()
          const work = effect.pipe(Effect.provideService(TransactionId, id), Effect.provide(context))
          // WHY: No other request can run between two statements of a synchronous effect.
          const exit = yield* attempt(() => runInTransaction(storage, work))
          if (Exit.isFailure(exit)) interruptSuspendedFiber(exit.cause)
          return yield* exit
        }),
      }),
    )
  }
}

export const transact = <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E | DatabaseError, R | Database> =>
  Effect.flatMap(Database, (database) => database.transact(effect))
