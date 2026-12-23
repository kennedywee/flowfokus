import { DateTime, Effect } from 'effect'
import { Hono } from 'hono'
import { readJsonObject } from '../../http/idempotency.ts'
import { dayInTimeZone } from '../../http/time.ts'
import { getStaff, requirePermission } from '../auth.ts'
import {
  archiveEntry,
  archiveObject,
  createEntry,
  createObject,
  loadEntries,
  loadObjects,
  runEntryAction,
  serializeObject,
  updateEntry,
  updateObject,
} from '../domain/objects/index.ts'
import { type AppContext, effectHandler, jsonTransactionHandler, transactionHandler } from '../runtime.ts'
import { requireEntryFeature, requireFeature } from './feature.ts'

export const staffObjectRoutes = new Hono<AppContext>()

const nowIso = Effect.map(DateTime.now, DateTime.formatIso)
const readMoment = (timezone: string) =>
  Effect.map(DateTime.now, (now) => ({ nowIso: DateTime.formatIso(now), today: dayInTimeZone(now, timezone) }))
const canRead = requirePermission('members:read')
const canManage = requirePermission('settings:manage')
const canWrite = requirePermission('members:create')
const objectsOn = requireFeature('objects')

staffObjectRoutes.get(
  '/objects',
  canRead,
  objectsOn,
  effectHandler((c) =>
    Effect.gen(function* () {
      const objects = yield* loadObjects(c.env.caller.organization.id)
      const standalone = objects.filter(({ definition }) => definition.appId === null)
      return c.json({ data: standalone.map(({ definition, entries }) => serializeObject(definition, entries)) })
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
  requireEntryFeature,
  effectHandler((c) =>
    Effect.gen(function* () {
      const { organization, permissions } = yield* getStaff(c)
      return c.json({ data: yield* loadEntries(organization.id, c.req.param('id'), permissions) })
    }),
  ),
)

staffObjectRoutes.post(
  '/objects/:id/entries',
  canWrite,
  requireEntryFeature,
  jsonTransactionHandler((c, body) =>
    Effect.gen(function* () {
      const { organization, permissions, user } = yield* getStaff(c)
      const options = { recordedByUserId: user.id, permissions, ...(yield* readMoment(organization.timezone)) }
      const entry = yield* createEntry(organization.id, c.req.param('id'), body, options)
      return c.json({ data: entry }, 201)
    }),
  ),
)

staffObjectRoutes.patch(
  '/objects/:id/entries/:entryId',
  canWrite,
  requireEntryFeature,
  jsonTransactionHandler((c, body) =>
    Effect.gen(function* () {
      const { id, entryId } = c.req.param()
      const { organization, permissions } = yield* getStaff(c)
      const options = { permissions, ...(yield* readMoment(organization.timezone)) }
      return c.json({ data: yield* updateEntry(organization.id, id, entryId, body, options) })
    }),
  ),
)

staffObjectRoutes.post(
  '/objects/:id/entries/:entryId/actions/:actionId',
  canWrite,
  requireEntryFeature,
  effectHandler((c) =>
    Effect.gen(function* () {
      const body = yield* readJsonObject(c)
      const { organization, permissions } = yield* getStaff(c)
      const options = { permissions, ...(yield* readMoment(organization.timezone)) }
      return c.json({ data: yield* runEntryAction(organization.id, c.req.param(), body, options) })
    }),
  ),
)

staffObjectRoutes.post(
  '/objects/:id/entries/:entryId/archive',
  canWrite,
  requireEntryFeature,
  transactionHandler((c) =>
    Effect.gen(function* () {
      const { id, entryId } = c.req.param()
      const { organization, permissions } = yield* getStaff(c)
      const options = { permissions, nowIso: yield* nowIso }
      return c.json({ data: yield* archiveEntry(organization.id, id, entryId, options) })
    }),
  ),
)
