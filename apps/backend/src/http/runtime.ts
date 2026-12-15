import { Cause, type Effect, Exit, Layer, ManagedRuntime, Option } from 'effect'
import type { Context, Handler } from 'hono'
import { Database, type DatabaseError } from '../db/client.ts'
import type { AppContext, EnvBindings } from '../env.ts'
import { ApiError, jsonError, renderApiError } from './errors.ts'
import { clockLayer } from './time.ts'

type AppServices = Database
type AppError = ApiError | DatabaseError
export type AppRuntime = ManagedRuntime.ManagedRuntime<AppServices, never>

export function createRequestRuntime(env: EnvBindings, now: () => Date): AppRuntime {
  return ManagedRuntime.make(Layer.mergeAll(Database.layer(env.DB), clockLayer(now)))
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
