import { Cause, type Effect, Exit, type ManagedRuntime, Option } from 'effect'
import type { Context, Env, Handler, MiddlewareHandler } from 'hono'
import { ApiError, jsonError, renderApiError } from './errors.ts'

export type EffectRuntime<Services> = ManagedRuntime.ManagedRuntime<Services, never>

interface EffectEnv<Services> extends Env {
  Variables: { runtime: EffectRuntime<Services> }
}

type Run<E extends Env, P extends string, A, Failure, Services> = (
  c: Context<E, P>,
) => Effect.Effect<A, ApiError | Failure, Services>

function handleFailure(c: Context, cause: Cause.Cause<unknown>): Response {
  const error = Cause.findErrorOption(cause)
  if (Option.isSome(error) && error.value instanceof ApiError) {
    return renderApiError(c, error.value)
  }
  console.error(Cause.pretty(cause))
  return jsonError(c, 500, 'internal_error', 'Something went wrong.')
}

export function createEffectHttp<Services, Failure, E extends EffectEnv<Services>>() {
  const run = <P extends string, A>(c: Context<E, P>, handler: Run<E, P, A, Failure, Services>) => {
    const { runtime }: { runtime: EffectRuntime<Services> } = c.var
    return runtime.runPromiseExit(handler(c))
  }

  return {
    effectHandler:
      <P extends string>(handler: Run<E, P, Response, Failure, Services>): Handler<E, P> =>
      async (c) => {
        const exit = await run(c, handler)
        return Exit.isSuccess(exit) ? exit.value : handleFailure(c, exit.cause)
      },
    effectMiddleware:
      (handler: Run<E, string, void, Failure, Services>): MiddlewareHandler<E> =>
      async (c, next) => {
        const exit = await run(c, handler)
        if (Exit.isFailure(exit)) return handleFailure(c, exit.cause)
        await next()
      },
  }
}
