import { DateTime, Effect } from 'effect'
import { type Context, Hono } from 'hono'
import { readJsonObject } from '../../http/idempotency.ts'
import { getStaff, requirePermission } from '../auth.ts'
import { describeScreens } from '../domain/apps/index.ts'
import { loadRecordFields, loadScreenFields, saveRecordFields, saveScreenFields } from '../domain/objects/index.ts'
import { type AppContext, effectHandler, jsonTransactionHandler } from '../runtime.ts'
import { requireFeature } from './feature.ts'

export const staffScreenFieldRoutes = new Hono<AppContext>()

const nowIso = Effect.map(DateTime.now, DateTime.formatIso)
const canManage = requirePermission('settings:manage')
const objectsOn = requireFeature('objects')
const readTarget = (c: Context<AppContext, '/screen-fields/:screen/:id'>) =>
  Effect.map(getStaff(c), ({ organization, permissions, user }) => ({
    userId: user.id,
    target: { organizationId: organization.id, permissions, screen: c.req.param('screen'), id: c.req.param('id') },
  }))

staffScreenFieldRoutes.get(
  '/screen-fields',
  canManage,
  objectsOn,
  effectHandler((c) =>
    Effect.gen(function* () {
      const { id } = c.env.caller.organization
      return c.json({ data: yield* describeScreens(id, yield* loadScreenFields(id)) })
    }),
  ),
)

staffScreenFieldRoutes.put(
  '/screen-fields/:screen',
  canManage,
  objectsOn,
  effectHandler((c) =>
    Effect.gen(function* () {
      const { id } = c.env.caller.organization
      const saved = yield* saveScreenFields(id, c.req.param('screen'), yield* readJsonObject(c), yield* nowIso)
      const [data] = yield* describeScreens(id, [saved])
      return c.json({ data })
    }),
  ),
)

staffScreenFieldRoutes.get(
  '/screen-fields/:screen/:id',
  objectsOn,
  effectHandler((c) =>
    Effect.gen(function* () {
      const { target } = yield* readTarget(c)
      return c.json({ data: yield* loadRecordFields(target) })
    }),
  ),
)

staffScreenFieldRoutes.put(
  '/screen-fields/:screen/:id',
  objectsOn,
  jsonTransactionHandler((c, body) =>
    Effect.gen(function* () {
      const { target, userId } = yield* readTarget(c)
      return c.json({ data: yield* saveRecordFields(target, body, { nowIso: yield* nowIso, userId }) })
    }),
  ),
)
