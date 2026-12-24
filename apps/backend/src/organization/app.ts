import { Hono } from 'hono'
import { ApiError, jsonError, renderApiError } from '../http/errors.ts'
import type { EffectRuntime } from '../http/runtime.ts'
import { requireArea } from './auth.ts'
import { memberRoutes } from './routes/member.ts'
import { publicRoutes } from './routes/public.ts'
import { staffAppRoutes } from './routes/staff-apps.ts'
import { staffAutomationRoutes } from './routes/staff-automations.ts'
import { staffAvailabilityRoutes } from './routes/staff-availability.ts'
import { staffCatalogRoutes } from './routes/staff-catalog.ts'
import { staffFormRoutes } from './routes/staff-forms.ts'
import { staffMemberRoutes } from './routes/staff-members.ts'
import { staffObjectRoutes } from './routes/staff-objects.ts'
import { staffScreenFieldRoutes } from './routes/staff-screen-fields.ts'
import { staffProgramRoutes } from './routes/staff-programs.ts'
import { staffSalesRoutes } from './routes/staff-sales.ts'
import { staffSettingsRoutes } from './routes/staff-settings.ts'
import type { AppContext, AppServices } from './runtime.ts'

export function createOrganizationApp(runtime: EffectRuntime<AppServices>): Hono<AppContext> {
  const app = new Hono<AppContext>()

  app.use('*', async (c, next) => {
    c.set('runtime', runtime)
    await next()
  })

  app.use('/public/*', requireArea('public'))
  app.route('/public', publicRoutes)

  app.use('/member/*', requireArea('member'))
  app.route('/member', memberRoutes)

  app.use('/staff/*', requireArea('staff'))
  app.route('/staff', staffSettingsRoutes)
  app.route('/staff/members', staffMemberRoutes)
  app.route('/staff', staffFormRoutes)
  app.route('/staff', staffObjectRoutes)
  app.route('/staff', staffScreenFieldRoutes)
  app.route('/staff', staffAppRoutes)
  app.route('/staff', staffAutomationRoutes)
  app.route('/staff', staffCatalogRoutes)
  app.route('/staff', staffProgramRoutes)
  app.route('/staff', staffAvailabilityRoutes)
  app.route('/staff', staffSalesRoutes)

  app.notFound((c) => jsonError(c, 404, 'not_found', 'The record was not found.'))
  app.onError((error, c) => {
    if (error instanceof ApiError) return renderApiError(c, error)
    console.error(error)
    return jsonError(c, 500, 'internal_error', 'Something went wrong.')
  })

  return app
}
