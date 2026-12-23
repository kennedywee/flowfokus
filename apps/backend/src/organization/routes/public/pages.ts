import { Effect } from 'effect'
import { Hono } from 'hono'
import { loadPublicPage } from '../../domain/apps/index.ts'
import { type AppContext, effectHandler } from '../../runtime.ts'

export const publicPageRoutes = new Hono<AppContext>()

publicPageRoutes.get(
  '/pages/:app/:page',
  effectHandler<'/pages/:app/:page'>((c) => Effect.map(loadPublicPage(c.env.caller.organization.id, c.req.param()), (data) => c.json({ data }))),
)
