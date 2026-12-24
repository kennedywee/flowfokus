import { DateTime, Effect } from 'effect'
import { Hono } from 'hono'
import type { OrganizationRow } from '../../directory/schema.ts'
import type { ApiError } from '../../http/errors.ts'
import { readJsonObject } from '../../http/idempotency.ts'
import { getStaff, requirePermission } from '../auth.ts'
import type { Database, DatabaseError } from '../db/client.ts'
import {
  archiveAutomation,
  createAutomation,
  loadAutomation,
  loadAutomationRuns,
  loadAutomations,
  publishDraft,
  saveDraft,
  switchAutomation,
} from '../domain/automations/index.ts'
import { type AppContext, effectHandler } from '../runtime.ts'

export const staffAutomationRoutes = new Hono<AppContext>()

const canManage = requirePermission('settings:manage')

type Write = (
  organization: OrganizationRow,
  id: string,
  body: Record<string, unknown>,
  actor: { userId: string; nowIso: string },
) => Effect.Effect<void, ApiError | DatabaseError, Database>

const writeHandler = (write: Write) =>
  effectHandler<'/automations/:id'>((c) =>
    Effect.gen(function* () {
      const { organization, user } = yield* getStaff(c)
      const id = c.req.param('id')
      const nowIso = DateTime.formatIso(yield* DateTime.now)
      yield* write(organization, id, yield* readJsonObject(c), { userId: user.id, nowIso })
      return c.json({ data: yield* loadAutomation(organization.id, id) })
    }),
  )

staffAutomationRoutes.get(
  '/automations',
  canManage,
  effectHandler((c) => Effect.map(loadAutomations(c.env.caller.organization.id), (data) => c.json({ data }))),
)

staffAutomationRoutes.post(
  '/automations',
  canManage,
  effectHandler((c) =>
    Effect.gen(function* () {
      const { organization, user } = yield* getStaff(c)
      const nowIso = DateTime.formatIso(yield* DateTime.now)
      const id = yield* createAutomation(organization.id, yield* readJsonObject(c), { userId: user.id, nowIso })
      return c.json({ data: yield* loadAutomation(organization.id, id) }, 201)
    }),
  ),
)

staffAutomationRoutes.get(
  '/automations/:id',
  canManage,
  effectHandler((c) => Effect.map(loadAutomation(c.env.caller.organization.id, c.req.param('id')), (data) => c.json({ data }))),
)

staffAutomationRoutes.put(
  '/automations/:id/draft',
  canManage,
  writeHandler(({ id: organizationId }, ...rest) => saveDraft(organizationId, ...rest)),
)
staffAutomationRoutes.post('/automations/:id/publish', canManage, writeHandler(publishDraft))
staffAutomationRoutes.post('/automations/:id/switch', canManage, writeHandler(switchAutomation))
staffAutomationRoutes.post(
  '/automations/:id/archive',
  canManage,
  effectHandler((c) =>
    Effect.gen(function* () {
      const { organization, user } = yield* getStaff(c)
      const id = c.req.param('id')
      const nowIso = DateTime.formatIso(yield* DateTime.now)
      yield* archiveAutomation(organization, id, yield* readJsonObject(c), { userId: user.id, nowIso })
      return c.json({ data: { id } })
    }),
  ),
)

staffAutomationRoutes.get(
  '/automation-runs',
  canManage,
  requirePermission('members:read'),
  effectHandler((c) =>
    Effect.map(loadAutomationRuns(c.env.caller.organization.id, c.req.query('automation_id')), (data) => c.json({ data })),
  ),
)
