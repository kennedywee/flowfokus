import { Cause, type Effect, Exit, Layer, ManagedRuntime, Option } from 'effect'
import type { Context, Handler, MiddlewareHandler } from 'hono'
import { Database, type DatabaseError } from '../db/client.ts'
import { ApiEnv, type AppContext, type EnvBindings } from '../env.ts'
import { Workos } from '../integrations/workos.ts'
import { ApiError, jsonError, renderApiError } from './errors.ts'
import { clockLayer } from './time.ts'

export type AppServices = ApiEnv | Database | Workos
export type AppError = ApiError | DatabaseError
export type AppRuntime = ManagedRuntime.ManagedRuntime<AppServices, never>

function createRequestLayer(env: EnvBindings, now: () => Date): Layer.Layer<AppServices> {
  const envLayer = ApiEnv.layer(env)
  const workosLayer = Workos.layer.pipe(Layer.provide(envLayer))
  return Layer.mergeAll(envLayer, Database.layer(env.DB), workosLayer, clockLayer(now))
}

export function createRequestRuntime(env: EnvBindings, now: () => Date): AppRuntime {
  return ManagedRuntime.make(createRequestLayer(env, now))
}

function handleFailure(c: Context<AppContext, string>, cause: Cause.Cause<AppError>): Response {
  const error = Cause.findErrorOption(cause)
  if (Option.isSome(error) && error.value instanceof ApiError) {
    return renderApiError(c, error.value)
  }
  console.error(Cause.pretty(cause))
  return jsonError(c, 500, 'internal_error', 'Something went wrong.')
}

export function effectHandler<P extends string>(
  handler: (c: Context<AppContext, P>) => Effect.Effect<Response, AppError, AppServices>,
): Handler<AppContext, P> {
  return async (c) => {
    const exit = await c.get('runtime').runPromiseExit(handler(c))
    if (Exit.isSuccess(exit)) {
      return exit.value
    }
    return handleFailure(c, exit.cause)
  }
}

export function effectMiddleware(
  run: (c: Context<AppContext>) => Effect.Effect<void, AppError, AppServices>,
): MiddlewareHandler<AppContext> {
  return async (c, next) => {
    const exit = await c.get('runtime').runPromiseExit(run(c))
    if (Exit.isFailure(exit)) {
      return handleFailure(c, exit.cause)
    }
    await next()
  }
}
