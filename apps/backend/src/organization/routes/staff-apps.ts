import type { Schemas } from '@flowfokus/api'
import { DateTime, Effect } from 'effect'
import { Hono } from 'hono'
import type { Directory, DirectoryError } from '../../directory/client.ts'
import type { ApiError } from '../../http/errors.ts'
import { readJsonObject } from '../../http/idempotency.ts'
import { dayInTimeZone } from '../../http/time.ts'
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
  restoreVersion,
  saveDraft,
} from '../domain/apps/index.ts'
import { type AppContext, effectHandler } from '../runtime.ts'
import { requireFeature } from './feature.ts'

export const staffAppRoutes = new Hono<AppContext>()

const canRead = requirePermission('members:read')
const canManage = requirePermission('settings:manage')
const appsOn = requireFeature('apps')

type Write = (
  organizationId: string,
  appId: string,
  body: Record<string, unknown>,
  actor: AppActor,
  nowIso: string,
) => Effect.Effect<void, ApiError | DatabaseError | DirectoryError, AppCode | Database | Directory>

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

staffAppRoutes.get(
  '/app-blueprints',
  canManage,
  appsOn,
  effectHandler((c) => Effect.sync(() => c.json({ data: BLUEPRINTS }))),
)

staffAppRoutes.get(
  '/apps',
  canManage,
  appsOn,
  effectHandler((c) => Effect.map(loadApps(c.env.caller.organization.id), (data) => c.json({ data }))),
)

staffAppRoutes.post(
  '/apps',
  canManage,
  appsOn,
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
  appsOn,
  effectHandler((c) =>
    Effect.map(loadAppDetail(c.env.caller.organization.id, c.req.param('id')), (data) => c.json({ data })),
  ),
)

staffAppRoutes.get(
  '/apps/:id/runs',
  canManage,
  canRead,
  appsOn,
  effectHandler((c) =>
    Effect.map(loadAppRuns(c.env.caller.organization.id, c.req.param('id')), (data) => c.json({ data })),
  ),
)

staffAppRoutes.put('/apps/:id/draft', canManage, appsOn, writeHandler(saveDraft))
staffAppRoutes.post(
  '/apps/:id/draft/discard',
  canManage,
  appsOn,
  writeHandler((organizationId, appId, body, _actor, nowIso) => discardDraft(organizationId, appId, body, nowIso)),
)
staffAppRoutes.post('/apps/:id/apply', canManage, appsOn, writeHandler(applyDraft))
staffAppRoutes.post('/apps/:id/restore', canManage, appsOn, writeHandler(restoreVersion))
staffAppRoutes.post('/apps/:id/archive', canManage, appsOn, writeHandler(archiveApp))

staffAppRoutes.get(
  '/app-pages/:app/:page',
  appsOn,
  effectHandler((c) =>
    Effect.gen(function* () {
      const { organization, permissions } = yield* getStaff(c)
      const today = dayInTimeZone(yield* DateTime.now, organization.timezone)
      const reader = { organizationId: organization.id, permissions, today }
      const draft = c.req.query('draft') === 'true'
      return c.json({ data: yield* loadAppPage(reader, c.req.param(), { draft }) })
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

staffAppRoutes.get('/members/:id/app-panels', canRead, appsOn, panelsHandler('member'))
staffAppRoutes.get('/programs/:id/app-panels', canRead, appsOn, panelsHandler('program'))
staffAppRoutes.get('/sales/:id/app-panels', canRead, appsOn, panelsHandler('sale'))
