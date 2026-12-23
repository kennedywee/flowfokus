import { DateTime, Effect } from 'effect'
import { Hono } from 'hono'
import { readJsonObject } from '../../http/idempotency.ts'
import { getActor, requirePermission } from '../auth.ts'
import { loadMemberById } from '../domain/bookings/index.ts'
import {
  archiveForm,
  createForm,
  loadLiveForms,
  loadMemberFormRecords,
  recordFormForMember,
  serializeForm,
  serializeFormRecords,
  updateForm,
} from '../domain/forms/index.ts'
import { type AppContext, effectHandler, jsonTransactionHandler, transactionHandler } from '../runtime.ts'
import { requireFormsFeature } from './forms-feature.ts'

export const staffFormRoutes = new Hono<AppContext>()

const nowIso = Effect.map(DateTime.now, DateTime.formatIso)

staffFormRoutes.get(
  '/forms',
  requirePermission('members:read'),
  requireFormsFeature,
  effectHandler((c) =>
    Effect.gen(function* () {
      const forms = yield* loadLiveForms(c.env.caller.organization.id)
      return c.json({ data: forms.map(serializeForm) })
    }),
  ),
)

staffFormRoutes.post(
  '/forms',
  requirePermission('settings:manage'),
  requireFormsFeature,
  jsonTransactionHandler((c, body) =>
    Effect.gen(function* () {
      const form = yield* createForm(c.env.caller.organization.id, body, yield* nowIso)
      return c.json({ data: serializeForm(form) }, 201)
    }),
  ),
)

staffFormRoutes.patch(
  '/forms/:id',
  requirePermission('settings:manage'),
  requireFormsFeature,
  jsonTransactionHandler((c, body) =>
    Effect.gen(function* () {
      const form = yield* updateForm(c.env.caller.organization.id, c.req.param('id'), body, yield* nowIso)
      return c.json({ data: serializeForm(form) })
    }),
  ),
)

staffFormRoutes.post(
  '/forms/:id/archive',
  requirePermission('settings:manage'),
  requireFormsFeature,
  transactionHandler((c) =>
    Effect.gen(function* () {
      const form = yield* archiveForm(c.env.caller.organization.id, c.req.param('id'), yield* nowIso)
      return c.json({ data: serializeForm(form) })
    }),
  ),
)

staffFormRoutes.get(
  '/members/:id/form_records',
  requirePermission('members:read'),
  requireFormsFeature,
  effectHandler((c) =>
    Effect.gen(function* () {
      const { organization } = c.env.caller
      const member = yield* loadMemberById(organization.id, c.req.param('id'))
      return c.json({ data: yield* loadMemberFormRecords(organization.id, member.id) })
    }),
  ),
)

staffFormRoutes.post(
  '/members/:id/form_records',
  requirePermission('members:create'),
  requireFormsFeature,
  effectHandler((c) =>
    Effect.gen(function* () {
      const { organization } = c.env.caller
      const actor = yield* getActor(c)
      const body = yield* readJsonObject(c)
      const member = yield* loadMemberById(organization.id, c.req.param('id'))
      const record = yield* recordFormForMember(organization.id, member.id, body, {
        recordedByUserId: actor.id,
        nowIso: yield* nowIso,
      })
      const [data] = yield* serializeFormRecords(organization.id, member.id, [record])
      return c.json({ data }, 201)
    }),
  ),
)
