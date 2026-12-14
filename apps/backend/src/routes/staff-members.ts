import type { Schemas } from '@flowfokus/api'
import { and, desc, eq, or, sql } from 'drizzle-orm'
import { DateTime, Effect, Predicate } from 'effect'
import { Hono } from 'hono'
import { Database } from '../db/client.ts'
import { memberLinkCodes, members } from '../db/schema.ts'
import type { AppContext } from '../env.ts'
import { getActor, getStaffOrganization, requirePermission, requireStaff } from '../http/auth.ts'
import { apiError } from '../http/errors.ts'
import { readJsonObject, requireIdempotencyKey } from '../http/idempotency.ts'
import { effectHandler } from '../http/runtime.ts'
import {
  CODE_LIFETIME_DAYS,
  digestLinkCode,
  expireActiveMemberLinkCodes,
  generateLinkCode,
} from '../domain/member-links/index.ts'
import { loadMemberDetail, loadSales } from '../domain/serializers/index.ts'
import { recordRenewalSale } from '../domain/sales/index.ts'

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/

export const staffMemberRoutes = new Hono<AppContext>()

staffMemberRoutes.use('*', requireStaff)

staffMemberRoutes.get(
  '/',
  requirePermission('members:read'),
  effectHandler((c) =>
    Effect.gen(function* () {
      const database = yield* Database
      const organization = yield* getStaffOrganization(c)
      const q = c.req.query('q')?.trim().toLowerCase() ?? ''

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
          .limit(200),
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
  effectHandler((c) =>
    Effect.gen(function* () {
      const database = yield* Database
      const organization = yield* getStaffOrganization(c)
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
      return c.json({ data: detail })
    }),
  ),
)

staffMemberRoutes.post(
  '/',
  requirePermission('members:create'),
  effectHandler((c) =>
    Effect.gen(function* () {
      const database = yield* Database
      const organization = yield* getStaffOrganization(c)
      const body = yield* readJsonObject(c)
      const name = Predicate.isString(body.name) ? body.name.trim().replace(/\s+/g, ' ') : ''
      const email = Predicate.isString(body.email) ? body.email.trim().toLowerCase() : ''

      const errors: Record<string, string[]> = {}
      if (!name) errors.name = ["can't be blank"]
      else if (name.length > 200) errors.name = ['is too long (maximum is 200 characters)']
      if (!email) errors.email = ["can't be blank"]
      else if (email.length > 320 || !EMAIL_RE.test(email)) errors.email = ['is not a valid email address']

      if (Object.keys(errors).length > 0) {
        return yield* apiError(422, 'validation_failed', 'Member is invalid.', errors)
      }

      const existing = yield* database.query((db) =>
        db
          .select({ id: members.id })
          .from(members)
          .where(and(eq(members.organizationId, organization.id), sql`lower(${members.email}) = ${email}`))
          .limit(1),
      )
      if (existing[0]) {
        return yield* apiError(422, 'validation_failed', 'Member is invalid.', {
          email: ['is already used by another member'],
        })
      }

      const id = crypto.randomUUID()
      const nowIso = DateTime.formatIso(yield* DateTime.now)
      yield* database.query((db) =>
        db.insert(members).values({
          id,
          organizationId: organization.id,
          name,
          email,
          createdAt: nowIso,
          updatedAt: nowIso,
        }),
      )

      const data: Schemas['Member'] = { id, name, email, created_at: nowIso }
      return c.json({ data }, 201)
    }),
  ),
)

staffMemberRoutes.post(
  '/:member_id/link',
  requirePermission('members:link'),
  effectHandler((c) =>
    Effect.gen(function* () {
      const database = yield* Database
      const organization = yield* getStaffOrganization(c)
      const actor = yield* getActor(c)
      const memberId = c.req.param('member_id')

      const rows = yield* database.query((db) =>
        db
          .select()
          .from(members)
          .where(and(eq(members.organizationId, organization.id), eq(members.id, memberId)))
          .limit(1),
      )
      const member = rows[0]
      if (!member) return yield* apiError(404, 'not_found', 'The record was not found.')
      if (member.userId) {
        return yield* apiError(
          422,
          'member_already_linked',
          `${member.name} is already linked to a sign-in. Unlink first to issue a new code.`,
        )
      }

      const now = yield* DateTime.now
      const nowIso = DateTime.formatIso(now)
      const expiresAt = DateTime.formatIso(DateTime.add(now, { days: CODE_LIFETIME_DAYS }))
      const code = generateLinkCode()
      const codeDigest = yield* digestLinkCode(code)

      yield* expireActiveMemberLinkCodes(organization.id, member.id, nowIso)

      yield* database.query((db) =>
        db.insert(memberLinkCodes).values({
          id: crypto.randomUUID(),
          organizationId: organization.id,
          memberId: member.id,
          createdByUserId: actor.id,
          codeDigest,
          expiresAt,
          createdAt: nowIso,
          updatedAt: nowIso,
        }),
      )

      return c.json({ data: { member_id: member.id, code, expires_at: expiresAt } }, 201)
    }),
  ),
)

staffMemberRoutes.delete(
  '/:member_id/link',
  requirePermission('members:link'),
  effectHandler((c) =>
    Effect.gen(function* () {
      const database = yield* Database
      const organization = yield* getStaffOrganization(c)
      const memberId = c.req.param('member_id')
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
      yield* expireActiveMemberLinkCodes(organization.id, member.id, nowIso)
      yield* database.query((db) =>
        db.update(members).set({ userId: null, updatedAt: nowIso }).where(eq(members.id, member.id)),
      )

      const updated = { ...member, userId: null }
      const { detail } = yield* loadMemberDetail(organization.id, updated, nowIso)
      return c.json({ data: detail })
    }),
  ),
)

staffMemberRoutes.post(
  '/:member_id/renewals',
  requirePermission('purchases:create'),
  effectHandler((c) =>
    Effect.gen(function* () {
      const organization = yield* getStaffOrganization(c)
      const actor = yield* getActor(c)
      const idempotencyKey = yield* requireIdempotencyKey(c)
      const body = yield* readJsonObject(c)
      const locationId = Predicate.isString(body.location_id) ? body.location_id : ''
      const nowIso = DateTime.formatIso(yield* DateTime.now)

      const { saleId, created } = yield* recordRenewalSale(
        organization,
        actor.id,
        idempotencyKey,
        c.req.param('member_id'),
        locationId,
        nowIso,
      )
      const { staff } = yield* loadSales(organization.id, { saleId })
      const sale = staff[0]
      if (!sale) return yield* apiError(404, 'not_found', 'The record was not found.')
      return c.json({ data: sale }, created ? 201 : 200)
    }),
  ),
)
