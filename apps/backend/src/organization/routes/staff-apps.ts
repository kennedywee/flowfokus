import type { Schemas } from '@flowfokus/api'
import { DateTime, Effect } from 'effect'
import { type Context, Hono } from 'hono'
import type { ApiError } from '../../http/errors.ts'
import { readJsonObject } from '../../http/idempotency.ts'
import { dayInTimeZone } from '../../http/time.ts'
import type { ApiEnv } from '../../env.ts'
import type { AppCode } from '../../sandbox/service.ts'
import { getStaff, requirePermission } from '../auth.ts'
import type { Database, DatabaseError } from '../db/client.ts'
import {
  type AppActor,
  applyDraft,
  archiveApp,
  BLUEPRINTS,
  createApp,
  discardDraft,
  loadAppDetail,
  loadAppPage,
  loadAppPanels,
  loadAppRuns,
  loadApps,
  loadViewCode,
  restoreVersion,
  saveDraft,
  changeShape,
  loadShape,
  previewShapePage,
  startShape,
  undoShape,
} from '../domain/apps/index.ts'
import { type AppContext, effectHandler } from '../runtime.ts'

export const staffAppRoutes = new Hono<AppContext>()

const canRead = requirePermission('members:read')
const canManage = requirePermission('settings:manage')

const readPageReader = Effect.fnUntraced(function* (c: Context<AppContext>) {
  const { organization, permissions } = yield* getStaff(c)
  const now = yield* DateTime.now
  const today = dayInTimeZone(now, organization.timezone)
  return { organizationId: organization.id, organization, permissions, today, nowIso: DateTime.formatIso(now) }
})

type Write = (
  organizationId: string,
  appId: string,
  body: Record<string, unknown>,
  actor: AppActor,
  nowIso: string,
) => Effect.Effect<void, ApiError | DatabaseError, ApiEnv | AppCode | Database>

const writeHandler = (write: Write) =>
  effectHandler<'/apps/:id'>((c) =>
    Effect.gen(function* () {
      const { organization, user } = yield* getStaff(c)
      const id = c.req.param('id')
      const nowIso = DateTime.formatIso(yield* DateTime.now)
      yield* write(organization.id, id, yield* readJsonObject(c), { userId: user.id, source: 'staff' }, nowIso)
      return c.json({ data: yield* loadAppDetail(organization.id, id) })
    }),
  )

type ShapeWrite = (
  organizationId: string,
  body: Record<string, unknown>,
  actor: AppActor,
  nowIso: string,
) => Effect.Effect<void, ApiError | DatabaseError, ApiEnv | AppCode | Database>

const shapeHandler = (write: ShapeWrite) =>
  effectHandler((c) =>
    Effect.gen(function* () {
      const { organization, user } = yield* getStaff(c)
      const nowIso = DateTime.formatIso(yield* DateTime.now)
      yield* write(organization.id, yield* readJsonObject(c), { userId: user.id, source: 'staff' }, nowIso)
      return c.json({ data: yield* loadShape(organization.id) })
    }),
  )

staffAppRoutes.get(
  '/shape',
  canManage,
  effectHandler((c) => Effect.map(loadShape(c.env.caller.organization.id), (data) => c.json({ data }))),
)
staffAppRoutes.patch('/shape', canManage, shapeHandler(changeShape))
staffAppRoutes.post('/shape/start', canManage, shapeHandler(startShape))
staffAppRoutes.post('/shape/undo', canManage, shapeHandler(undoShape))

staffAppRoutes.post(
  '/shape/preview',
  canManage,
  effectHandler((c) =>
    Effect.gen(function* () {
      return c.json({ data: yield* previewShapePage(yield* readPageReader(c), yield* readJsonObject(c)) })
    }),
  ),
)

staffAppRoutes.get(
  '/app-blueprints',
  canManage,
  effectHandler((c) => Effect.sync(() => c.json({ data: BLUEPRINTS }))),
)

staffAppRoutes.get(
  '/apps',
  canManage,
  effectHandler((c) => Effect.map(loadApps(c.env.caller.organization.id), (data) => c.json({ data }))),
)

staffAppRoutes.post(
  '/apps',
  canManage,
  effectHandler((c) =>
    Effect.gen(function* () {
      const { organization, user } = yield* getStaff(c)
      const nowIso = DateTime.formatIso(yield* DateTime.now)
      const actor = { userId: user.id, source: 'staff' } as const
      const id = yield* createApp(organization.id, yield* readJsonObject(c), actor, nowIso)
      return c.json({ data: yield* loadAppDetail(organization.id, id) }, 201)
    }),
  ),
)

staffAppRoutes.get(
  '/apps/:id',
  canManage,
  effectHandler((c) =>
    Effect.map(loadAppDetail(c.env.caller.organization.id, c.req.param('id')), (data) => c.json({ data })),
  ),
)

staffAppRoutes.get(
  '/apps/:id/runs',
  canManage,
  canRead,
  effectHandler((c) =>
    Effect.map(loadAppRuns(c.env.caller.organization.id, c.req.param('id')), (data) => c.json({ data })),
  ),
)

staffAppRoutes.put('/apps/:id/draft', canManage, writeHandler(saveDraft))
staffAppRoutes.post(
  '/apps/:id/draft/discard',
  canManage,
  writeHandler((organizationId, appId, body, _actor, nowIso) => discardDraft(organizationId, appId, body, nowIso)),
)
staffAppRoutes.post('/apps/:id/apply', canManage, writeHandler(applyDraft))
staffAppRoutes.post('/apps/:id/restore', canManage, writeHandler(restoreVersion))
staffAppRoutes.post('/apps/:id/archive', canManage, writeHandler(archiveApp))

staffAppRoutes.get(
  '/app-pages/:app/:page',
  effectHandler<'/app-pages/:app/:page'>((c) =>
    Effect.gen(function* () {
      const draft = c.req.query('draft') === 'true'
      return c.json({ data: yield* loadAppPage(yield* readPageReader(c), c.req.param(), { draft }) })
    }),
  ),
)

staffAppRoutes.get(
  '/app-views/:app/:view',
  effectHandler<'/app-views/:app/:view'>((c) =>
    Effect.gen(function* () {
      const { organization, permissions } = yield* getStaff(c)
      const draft = c.req.query('draft') === 'true'
      return c.json({ data: yield* loadViewCode({ organizationId: organization.id, permissions }, c.req.param(), { draft }) })
    }),
  ),
)

const panelsHandler = (screen: Schemas['ScreenName']) =>
  effectHandler<'/members/:id/app-panels'>((c) =>
    Effect.gen(function* () {
      const { organization, permissions } = yield* getStaff(c)
      const target = { organizationId: organization.id, permissions, screen, id: c.req.param('id') }
      return c.json({ data: yield* loadAppPanels(target) })
    }),
  )

staffAppRoutes.get('/members/:id/app-panels', canRead, panelsHandler('member'))
staffAppRoutes.get('/programs/:id/app-panels', canRead, panelsHandler('program'))
staffAppRoutes.get('/sales/:id/app-panels', canRead, panelsHandler('sale'))
