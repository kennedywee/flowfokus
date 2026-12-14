import { Hono } from 'hono'
import type { AppContext } from './env.ts'
import { ApiError, jsonError, renderApiError } from './http/errors.ts'
import { createRequestRuntime } from './http/runtime.ts'
import { healthRoutes } from './routes/health.ts'
import { memberRoutes } from './routes/member.ts'
import { publicRoutes } from './routes/public.ts'
import { staffCatalogRoutes } from './routes/staff-catalog.ts'
import { staffMemberRoutes } from './routes/staff-members.ts'
import { staffProgramRoutes } from './routes/staff-programs.ts'
import { staffSalesRoutes } from './routes/staff-sales.ts'
import { staffMembershipsRoute, staffSettingsRoutes } from './routes/staff-settings.ts'
import { webhookRoutes } from './routes/webhooks.ts'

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
  })

  app.route('/', healthRoutes)
  app.route('/public', publicRoutes)
  app.route('/staff', staffMembershipsRoute)
  app.route('/staff', staffSettingsRoutes)
  app.route('/staff/members', staffMemberRoutes)
  app.route('/staff', staffCatalogRoutes)
  app.route('/staff', staffProgramRoutes)
  app.route('/staff', staffSalesRoutes)
  app.route('/member', memberRoutes)
  app.route('/webhooks', webhookRoutes)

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
