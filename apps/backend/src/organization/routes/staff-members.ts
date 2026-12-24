import type { Schemas } from '@flowfokus/api'
import { and, desc, eq, or, sql } from 'drizzle-orm'
import { DateTime, Effect, Predicate } from 'effect'
import { type Context, Hono } from 'hono'
import { Database, type DatabaseError } from '../db/client.ts'
import { type MemberRow, members } from '../db/schema.ts'
import { getActor, getStaff, requirePermission } from '../auth.ts'
import { type ApiError, apiError } from '../../http/errors.ts'
import { dayInTimeZone } from '../../http/time.ts'
import { readOffset } from '../../http/paging.ts'
import { readJsonObject, requireIdempotencyKey } from '../../http/idempotency.ts'
import { askRenewal, decideThen } from '../domain/decisions/index.ts'
import { loadMemberHighlights, recordNewMemberAnswers } from '../domain/forms/index.ts'
import { allowSignIn, createMember, unlinkMember, updateMember } from '../domain/member-links/index.ts'
import { loadMemberDetail, loadSales } from '../domain/serializers/index.ts'
import { recordRenewalSale } from '../domain/sales/index.ts'
import { type AppContext, effectHandler, jsonTransactionHandler } from '../runtime.ts'
import { detectForms } from './detect-forms.ts'

export const staffMemberRoutes = new Hono<AppContext>()


staffMemberRoutes.get(
  '/',
  requirePermission('members:read'),
  effectHandler((c) =>
    Effect.gen(function* () {
      const database = yield* Database
      const organization = c.env.caller.organization
      const q = c.req.query('q')?.trim().toLowerCase() ?? ''
      const offset = yield* readOffset(c)

      const matches = q
        ? or(
            sql`instr(lower(${members.name}), ${q}) > 0`,
            sql`instr(lower(${members.email}), ${q}) > 0`,
          )
        : undefined
      const rows = yield* database.query((db) =>
        db
          .select()
          .from(members)
          .where(and(eq(members.organizationId, organization.id), matches))
          .orderBy(desc(members.createdAt), desc(members.id))
          .limit(200)
          .offset(offset),
      )

      const data: Schemas['Member'][] = rows.map((m) => ({
        id: m.id,
        name: m.name,
        email: m.email,
        created_at: m.createdAt,
      }))
      return c.json({ data })
    }),
  ),
)

staffMemberRoutes.get(
  '/:id',
  requirePermission('members:read'),
  detectForms,
  effectHandler((c) =>
    Effect.gen(function* () {
      const database = yield* Database
      const organization = c.env.caller.organization
      const memberId = c.req.param('id')
      const rows = yield* database.query((db) =>
        db
          .select()
          .from(members)
          .where(and(eq(members.organizationId, organization.id), eq(members.id, memberId)))
          .limit(1),
      )
      const member = rows[0]
      if (!member) return yield* apiError(404, 'not_found', 'The record was not found.')

      const nowIso = DateTime.formatIso(yield* DateTime.now)
      const { detail } = yield* loadMemberDetail(organization.id, member, nowIso)
      const highlights = c.get('hasForms') ? yield* loadMemberHighlights(organization.id, member.id) : []
      return c.json({ data: { ...detail, highlights } })
    }),
  ),
)

staffMemberRoutes.post(
  '/',
  requirePermission('members:create'),
  detectForms,
  jsonTransactionHandler((c, body) =>
    Effect.gen(function* () {
      const { organization } = c.env.caller
      const nowIso = DateTime.formatIso(yield* DateTime.now)
      const actor = yield* getActor(c)
      const input = { name: body.name, email: body.email, addedByUserId: actor.id }
      const { id, name, email } = yield* createMember(organization.id, input, nowIso)

      if (c.get('hasForms')) {
        yield* recordNewMemberAnswers(
          { organizationId: organization.id, memberId: id },
          body.answers,
          { recordedByUserId: actor.id, nowIso },
        )
      }

      const data: Schemas['Member'] = { id, name, email, created_at: nowIso }
      return c.json({ data }, 201)
    }),
  ),
)

const changeMember = (
  change: (
    organizationId: string,
    memberId: string,
    c: Context<AppContext>,
    nowIso: string,
  ) => Effect.Effect<MemberRow, ApiError | DatabaseError, Database>,
) =>
  effectHandler<'/:member_id'>((c) =>
    Effect.gen(function* () {
      const { organization } = c.env.caller
      const nowIso = DateTime.formatIso(yield* DateTime.now)
      const member = yield* change(organization.id, c.req.param('member_id'), c, nowIso)
      const { detail } = yield* loadMemberDetail(organization.id, member, nowIso)
      return c.json({ data: detail })
    }),
  )

const canManageAccess = requirePermission('members:link')

staffMemberRoutes.patch(
  '/:member_id',
  canManageAccess,
  changeMember((organizationId, id, c, nowIso) =>
    readJsonObject(c).pipe(Effect.flatMap((body) => updateMember(organizationId, id, body, nowIso))),
  ),
)
staffMemberRoutes.delete(
  '/:member_id/link',
  canManageAccess,
  changeMember((organizationId, id, _c, nowIso) => unlinkMember(organizationId, id, nowIso)),
)
staffMemberRoutes.post(
  '/:member_id/allow_sign_in',
  canManageAccess,
  changeMember((organizationId, id, _c, nowIso) => allowSignIn(organizationId, id, nowIso)),
)

staffMemberRoutes.post(
  '/:member_id/renewals',
  requirePermission('purchases:create'),
  effectHandler((c) =>
    Effect.gen(function* () {
      const organization = c.env.caller.organization
      const actor = yield* getActor(c)
      const idempotencyKey = yield* requireIdempotencyKey(c)
      const body = yield* readJsonObject(c)
      const locationId = Predicate.isString(body.location_id) ? body.location_id : ''
      const memberId = c.req.param('member_id')
      const now = yield* DateTime.now
      const nowIso = DateTime.formatIso(now)
      const { permissions } = yield* getStaff(c)

      const { saleId, created } = yield* decideThen(
        {
          organization,
          moment: { nowIso, today: dayInTimeZone(now, organization.timezone) },
          showCause: permissions.includes('settings:manage'),
          asked: askRenewal(organization.id, memberId, idempotencyKey),
        },
        recordRenewalSale(organization, actor.id, idempotencyKey, memberId, locationId, nowIso),
      )
      const { staff } = yield* loadSales(organization.id, { saleId })
      const sale = staff[0]
      if (!sale) return yield* apiError(404, 'not_found', 'The record was not found.')
      return c.json({ data: sale }, created ? 201 : 200)
    }),
  ),
)
