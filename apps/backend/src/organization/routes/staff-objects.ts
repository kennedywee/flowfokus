import { DateTime, Effect } from 'effect'
import { Hono } from 'hono'
import { getActor, requirePermission } from '../auth.ts'
import {
  archiveEntry,
  archiveObject,
  createEntry,
  createObject,
  loadEntries,
  loadObjects,
  serializeObject,
  updateEntry,
  updateObject,
} from '../domain/objects/index.ts'
import { type AppContext, effectHandler, jsonTransactionHandler, transactionHandler } from '../runtime.ts'
import { requireFeature } from './feature.ts'

export const staffObjectRoutes = new Hono<AppContext>()

const nowIso = Effect.map(DateTime.now, DateTime.formatIso)
const canRead = requirePermission('members:read')
const canManage = requirePermission('settings:manage')
const objectsOn = requireFeature('objects')

staffObjectRoutes.get(
  '/objects',
  canRead,
  objectsOn,
  effectHandler((c) =>
    Effect.gen(function* () {
      const objects = yield* loadObjects(c.env.caller.organization.id)
      return c.json({ data: objects.map(({ definition, entries }) => serializeObject(definition, entries)) })
    }),
  ),
)

staffObjectRoutes.post(
  '/objects',
  canManage,
  objectsOn,
  jsonTransactionHandler((c, body) =>
    Effect.gen(function* () {
      return c.json({ data: yield* createObject(c.env.caller.organization.id, body, yield* nowIso) }, 201)
    }),
  ),
)

staffObjectRoutes.patch(
  '/objects/:id',
  canManage,
  objectsOn,
  jsonTransactionHandler((c, body) =>
    Effect.gen(function* () {
      const { organization } = c.env.caller
      return c.json({ data: yield* updateObject(organization.id, c.req.param('id'), body, yield* nowIso) })
    }),
  ),
)

staffObjectRoutes.post(
  '/objects/:id/archive',
  canManage,
  objectsOn,
  transactionHandler((c) =>
    Effect.gen(function* () {
      return c.json({ data: yield* archiveObject(c.env.caller.organization.id, c.req.param('id'), yield* nowIso) })
    }),
  ),
)

staffObjectRoutes.get(
  '/objects/:id/entries',
  canRead,
  objectsOn,
  effectHandler((c) =>
    Effect.gen(function* () {
      return c.json({ data: yield* loadEntries(c.env.caller.organization.id, c.req.param('id')) })
    }),
  ),
)

staffObjectRoutes.post(
  '/objects/:id/entries',
  canManage,
  objectsOn,
  jsonTransactionHandler((c, body) =>
    Effect.gen(function* () {
      const actor = yield* getActor(c)
      const options = { recordedByUserId: actor.id, nowIso: yield* nowIso }
      const entry = yield* createEntry(c.env.caller.organization.id, c.req.param('id'), body, options)
      return c.json({ data: entry }, 201)
    }),
  ),
)

staffObjectRoutes.patch(
  '/objects/:id/entries/:entryId',
  canManage,
  objectsOn,
  jsonTransactionHandler((c, body) =>
    Effect.gen(function* () {
      const { id, entryId } = c.req.param()
      return c.json({ data: yield* updateEntry(c.env.caller.organization.id, id, entryId, body, yield* nowIso) })
    }),
  ),
)

staffObjectRoutes.post(
  '/objects/:id/entries/:entryId/archive',
  canManage,
  objectsOn,
  transactionHandler((c) =>
    Effect.gen(function* () {
      const { id, entryId } = c.req.param()
      return c.json({ data: yield* archiveEntry(c.env.caller.organization.id, id, entryId, yield* nowIso) })
    }),
  ),
)
