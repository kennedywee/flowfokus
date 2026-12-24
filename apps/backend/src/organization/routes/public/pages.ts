import { Effect } from 'effect'
import { Hono } from 'hono'
import { loadPublicPage, loadPublicViewCode } from '../../domain/apps/index.ts'
import { type AppContext, effectHandler } from '../../runtime.ts'

export const publicPageRoutes = new Hono<AppContext>()

publicPageRoutes.get(
  '/pages/:app/:page',
  effectHandler<'/pages/:app/:page'>((c) => Effect.map(loadPublicPage(c.env.caller.organization.id, c.req.param()), (data) => c.json({ data }))),
)

publicPageRoutes.get(
  '/pages/:app/:page/view',
  effectHandler<'/pages/:app/:page/view'>((c) => Effect.map(loadPublicViewCode(c.env.caller.organization.id, c.req.param()), (data) => c.json({ data }))),
)
