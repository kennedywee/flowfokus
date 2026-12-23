import { Effect, Layer, ManagedRuntime } from 'effect'
import type { Context } from 'hono'
import { Directory, type DirectoryError } from '../directory/client.ts'
import { ApiEnv, type EnvBindings } from '../env.ts'
import type { ApiError } from '../http/errors.ts'
import { readJsonObject } from '../http/idempotency.ts'
import { createEffectHttp, type EffectRuntime } from '../http/runtime.ts'
import { clockLayer } from '../http/time.ts'
import { AppCode } from '../sandbox/service.ts'
import type { Caller } from './caller.ts'
import { Database, type DatabaseError, transact } from './db/client.ts'
import type { MemberRow } from './db/schema.ts'

export type AppServices = ApiEnv | Directory | Database | AppCode

export interface AppContext {
  Bindings: { caller: Caller }
  Variables: { runtime: EffectRuntime<AppServices>; member?: MemberRow; hasForms?: boolean }
}

export function createOrganizationRuntime(
  env: EnvBindings,
  storage: DurableObjectStorage,
  now: () => Date,
): EffectRuntime<AppServices> {
  return ManagedRuntime.make(
    Layer.mergeAll(ApiEnv.layer(env), Directory.layer(env.DB), Database.layer(storage), clockLayer(now), AppCode.layer(env.APP_CODE)),
  )
}

export const { effectHandler, effectMiddleware } = createEffectHttp<
  AppServices,
  DatabaseError | DirectoryError,
  AppContext
>()

type WriteEffect = Effect.Effect<Response, ApiError | DatabaseError, ApiEnv | Database>

export const transactionHandler = <P extends string>(handler: (c: Context<AppContext, P>) => WriteEffect) =>
  effectHandler<P>((c) => transact(handler(c)))

export const jsonTransactionHandler = <P extends string>(
  handler: (c: Context<AppContext, P>, body: Record<string, unknown>) => WriteEffect,
) => effectHandler<P>((c) => readJsonObject(c).pipe(Effect.flatMap((body) => transact(handler(c, body)))))
