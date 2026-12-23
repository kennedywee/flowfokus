import { Effect } from 'effect'
import { Hono } from 'hono'
import { getMember, requireMember } from '../../auth.ts'
import { loadMemberPage } from '../../domain/apps/index.ts'
import { type AppContext, effectHandler } from '../../runtime.ts'

export const memberPageRoutes = new Hono<AppContext>()

memberPageRoutes.get(
  '/pages/:app/:page',
  requireMember,
  effectHandler((c) =>
    Effect.gen(function* () {
      const member = yield* getMember(c)
      return c.json({ data: yield* loadMemberPage(c.env.caller.organization.id, member.id, c.req.param()) })
    }),
  ),
)
