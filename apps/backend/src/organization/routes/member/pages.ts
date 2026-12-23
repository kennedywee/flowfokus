import { DateTime, Effect } from 'effect'
import { Hono } from 'hono'
import { getMember, requireMember } from '../../auth.ts'
import { loadMemberPage, runMemberPageAction } from '../../domain/apps/index.ts'
import { dayInTimeZone } from '../../../http/time.ts'
import { readJsonObject } from '../../../http/idempotency.ts'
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

memberPageRoutes.post(
  '/pages/:app/:page/entries/:entryId/actions/:actionId',
  requireMember,
  effectHandler((c) =>
    Effect.gen(function* () {
      const member = yield* getMember(c)
      const { organization } = c.env.caller
      const now = yield* DateTime.now
      const moment = { nowIso: DateTime.formatIso(now), today: dayInTimeZone(now, organization.timezone) }
      const body = yield* readJsonObject(c)
      return c.json({ data: yield* runMemberPageAction(organization.id, member.id, c.req.param(), body, moment) })
    }),
  ),
)
