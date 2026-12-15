import { Hono } from 'hono'
import type { AppContext } from './env.ts'
import { ApiError, jsonError, renderApiError } from './http/errors.ts'
import { createRequestRuntime } from './http/runtime.ts'
import { healthRoutes } from './routes/health.ts'

export interface CreateAppOptions {
  now?: () => Date
}

export function createApp(options: CreateAppOptions = {}): Hono<AppContext> {
  const app = new Hono<AppContext>()
  const now = options.now ?? (() => new Date())

  app.use('*', async (c, next) => {
    const runtime = createRequestRuntime(c.env, now)
    c.set('runtime', runtime)
    try {
      await next()
    } finally {
      await runtime.dispose()
    }
    c.header('Cache-Control', 'private, no-store')
  })

  app.route('/', healthRoutes)

  app.notFound((c) => jsonError(c, 404, 'not_found', 'The record was not found.'))

  app.onError((error, c) => {
    if (error instanceof ApiError) {
      return renderApiError(c, error)
    }
    console.error(error)
    return jsonError(c, 500, 'internal_error', 'Something went wrong.')
  })

  return app
}
