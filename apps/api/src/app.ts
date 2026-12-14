import { Hono } from 'hono'
import { createDb } from './db/client.ts'
import type { AppContext } from './env.ts'
import { ApiError, jsonError, mapDatabaseError } from './http/errors.ts'
import { healthRoutes } from './routes/health.ts'
import { publicRoutes } from './routes/public.ts'

export interface CreateAppOptions {
  now?: () => Date
}

export function createApp(options: CreateAppOptions = {}): Hono<AppContext> {
  const app = new Hono<AppContext>()
  const now = options.now ?? (() => new Date())

  app.use('*', async (c, next) => {
    c.set('db', createDb(c.env.DB))
    c.set('now', now())
    await next()
  })

  app.route('/', healthRoutes)
  app.route('/public', publicRoutes)

  app.notFound((c) => jsonError(c, 404, 'not_found', 'The record was not found.'))

  app.onError((error, c) => {
    if (error instanceof ApiError) {
      return jsonError(c, error.status, error.code, error.message, error.details)
    }
    const mapped = mapDatabaseError(error)
    if (mapped) {
      return jsonError(c, mapped.status, mapped.code, mapped.message, mapped.details)
    }
    console.error(error)
    return jsonError(c, 500, 'internal_error', 'Something went wrong.')
  })

  return app
}
