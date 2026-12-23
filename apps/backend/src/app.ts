import { Hono } from 'hono'
import { authenticateMember, authenticatePublic, authenticateStaff, verifyMemberEmail } from './gateway/auth.ts'
import { forwardToOrganization } from './gateway/forward.ts'
import { clientIp, rateLimit } from './gateway/rate-limit.ts'
import { assistantRoutes } from './gateway/routes/assistant.ts'
import { featureRoutes } from './gateway/routes/features.ts'
import { healthRoutes } from './gateway/routes/health.ts'
import { membershipRoutes } from './gateway/routes/memberships.ts'
import { operationsRoutes } from './gateway/routes/operations.ts'
import { teamRoutes } from './gateway/routes/team.ts'
import { webhookRoutes } from './gateway/routes/webhooks.ts'
import { createGatewayRuntime, type GatewayContext } from './gateway/runtime.ts'
import { ApiError, jsonError, renderApiError } from './http/errors.ts'

export interface CreateAppOptions {
  now?: () => Date
}

export function createApp(options: CreateAppOptions = {}): Hono<GatewayContext> {
  const app = new Hono<GatewayContext>()
  const now = options.now ?? (() => new Date())
  const callerUserId = (c: { get(key: 'caller'): GatewayContext['Variables']['caller'] }) => {
    const caller = c.get('caller')
    return caller?.area === 'member' ? caller.user.id : undefined
  }

  app.use('*', async (c, next) => {
    const runtime = createGatewayRuntime(c.env, now)
    c.set('runtime', runtime)
    try {
      await next()
    } finally {
      await runtime.dispose()
    }
    c.header('Cache-Control', 'private, no-store')
  })

  app.route('/', healthRoutes)
  app.route('/webhooks', webhookRoutes)
  app.route('/operations', operationsRoutes)

  app.use('/public/*', rateLimit('PUBLIC_RATE_LIMIT', (c) => clientIp(c, c.env)), authenticatePublic)
  app.all('/public/*', forwardToOrganization)

  app.use('/member/*', authenticateMember)
  app.post('/member/join', rateLimit('MEMBER_JOIN_RATE_LIMIT', callerUserId), verifyMemberEmail)
  app.post('/member/checkouts', rateLimit('MEMBER_CHECKOUT_RATE_LIMIT', callerUserId))
  app.all('/member/*', forwardToOrganization)

  app.route('/staff', membershipRoutes)
  app.use('/staff/*', authenticateStaff)
  app.route('/staff', featureRoutes)
  app.route('/staff', teamRoutes)
  app.route('/staff', assistantRoutes)
  app.all('/staff/*', forwardToOrganization)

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
