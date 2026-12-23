import { DateTime, Effect } from 'effect'
import { Hono } from 'hono'
import { readJsonObject, requireIdempotencyKey } from '../../../http/idempotency.ts'
import { requirePermission } from '../../auth.ts'
import { createTicketPrice, loadProgramDetail } from '../../domain/programs/index.ts'
import { type AppContext, effectHandler } from '../../runtime.ts'

export const staffProgramTicketRoutes = new Hono<AppContext>()

staffProgramTicketRoutes.post(
  '/programs/:program_id/tickets',
  requirePermission('programs:manage'),
  effectHandler((c) =>
    Effect.gen(function* () {
      const { organization } = c.env.caller
      const programId = c.req.param('program_id')
      const idempotencyKey = yield* requireIdempotencyKey(c)
      const body = yield* readJsonObject(c)
      const now = yield* DateTime.now
      const { created } = yield* createTicketPrice(organization, programId, idempotencyKey, body, now)
      return c.json({ data: yield* loadProgramDetail(organization, programId, now) }, created ? 201 : 200)
    }),
  ),
)
