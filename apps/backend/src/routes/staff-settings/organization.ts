import type { Schemas } from '@flowfokus/api'
import { and, eq } from 'drizzle-orm'
import { DateTime, Effect, Predicate } from 'effect'
import { Hono } from 'hono'
import { Database } from '../../db/client.ts'
import { locations, organizations } from '../../db/schema.ts'
import { serializeStaffOrganization } from '../../domain/serializers/index.ts'
import type { AppContext } from '../../env.ts'
import { getActor, getStaffOrganization, requirePermission, requireStaff } from '../../http/auth.ts'
import { apiError } from '../../http/errors.ts'
import { readJsonObject } from '../../http/idempotency.ts'
import { effectHandler } from '../../http/runtime.ts'
import { isValidTimeZone } from '../../http/time.ts'

const SALE_AFFIX_RE = /^[A-Za-z0-9#/._-]{0,12}$/
const MAX_SALE_NUMBER = 999_999_999

export const staffOrganizationRoutes = new Hono<AppContext>()

staffOrganizationRoutes.get(
  '/organization',
  requireStaff,
  effectHandler((c) =>
    Effect.gen(function* () {
      const organization = yield* getStaffOrganization(c)
      const actor = yield* getActor(c)
      const data = yield* serializeStaffOrganization(
        organization,
        actor,
        c.get('permissions') ?? [],
        Boolean(c.get('demo')),
      )
      return c.json({ data })
    }),
  ),
)

staffOrganizationRoutes.patch(
  '/organization',
  requireStaff,
  requirePermission('settings:manage'),
  effectHandler((c) =>
    Effect.gen(function* () {
      const database = yield* Database
      const organization = yield* getStaffOrganization(c)
      const actor = yield* getActor(c)
      const body = yield* readJsonObject(c)
      const nowIso = DateTime.formatIso(yield* DateTime.now)
      const updates: Partial<typeof organizations.$inferInsert> = { updatedAt: nowIso }
      const errors: Record<string, string[]> = {}

      if ('timezone' in body) {
        if (!Predicate.isString(body.timezone) || !isValidTimeZone(body.timezone.trim())) {
          errors.timezone = ['is not a known time zone']
        } else {
          updates.timezone = body.timezone.trim()
        }
      }
      if ('published' in body) {
        if (!Predicate.isBoolean(body.published)) {
          errors.published = ['must be true or false']
        } else {
          updates.published = body.published
        }
      }
      if ('sale_number_prefix' in body) {
        const val = Predicate.isString(body.sale_number_prefix) ? body.sale_number_prefix.trim() : ''
        if (!SALE_AFFIX_RE.test(val)) {
          errors.sale_number_prefix = ['can use up to 12 letters, digits, and # / . _ -']
        } else {
          updates.saleNumberPrefix = val
        }
      }
      if ('sale_number_suffix' in body) {
        const val = Predicate.isString(body.sale_number_suffix) ? body.sale_number_suffix.trim() : ''
        if (!SALE_AFFIX_RE.test(val)) {
          errors.sale_number_suffix = ['can use up to 12 letters, digits, and # / . _ -']
        } else {
          updates.saleNumberSuffix = val
        }
      }
      if ('next_sale_number' in body) {
        const val = body.next_sale_number
        if (!Predicate.isNumber(val) || !Number.isInteger(val) || val < 1 || val > MAX_SALE_NUMBER) {
          errors.next_sale_number = ['must be between 1 and 999999999']
        } else if (val < organization.nextSaleNumber) {
          errors.next_sale_number = [
            `can only go up. Sales up to ${organization.nextSaleNumber - 1} already have numbers.`,
          ]
        } else {
          updates.nextSaleNumber = val
        }
      }

      if (Object.keys(errors).length > 0) {
        return yield* apiError(422, 'validation_failed', 'Organization is invalid.', errors)
      }

      yield* database.query((db) => db.update(organizations).set(updates).where(eq(organizations.id, organization.id)))
      const refreshed = yield* database.query((db) =>
        db.select().from(organizations).where(eq(organizations.id, organization.id)).limit(1),
      )
      const updatedOrg = refreshed[0] ?? organization

      const data = yield* serializeStaffOrganization(
        updatedOrg,
        actor,
        c.get('permissions') ?? [],
        Boolean(c.get('demo')),
      )
      return c.json({ data })
    }),
  ),
)

staffOrganizationRoutes.post(
  '/locations',
  requireStaff,
  requirePermission('settings:manage'),
  effectHandler((c) =>
    Effect.gen(function* () {
      const database = yield* Database
      const organization = yield* getStaffOrganization(c)
      const body = yield* readJsonObject(c)
      const name = Predicate.isString(body.name) ? body.name.trim() : ''
      const address = Predicate.isString(body.address) && body.address.trim() ? body.address.trim() : null

      if (!name) {
        return yield* apiError(422, 'validation_failed', 'Location is invalid.', { name: ["can't be blank"] })
      }

      const existing = yield* database.query((db) =>
        db
          .select()
          .from(locations)
          .where(and(eq(locations.organizationId, organization.id), eq(locations.name, name)))
          .limit(1),
      )
      if (existing[0]) {
        return yield* apiError(422, 'validation_failed', 'Location is invalid.', { name: ['has already been taken'] })
      }

      const id = crypto.randomUUID()
      const nowIso = DateTime.formatIso(yield* DateTime.now)
      yield* database.query((db) =>
        db.insert(locations).values({
          id,
          organizationId: organization.id,
          name,
          address,
          createdAt: nowIso,
          updatedAt: nowIso,
        }),
      )

      const data: Schemas['Location'] = { id, name, address }
      return c.json({ data }, 201)
    }),
  ),
)

staffOrganizationRoutes.patch(
  '/locations/:id',
  requireStaff,
  requirePermission('settings:manage'),
  effectHandler((c) =>
    Effect.gen(function* () {
      const database = yield* Database
      const organization = yield* getStaffOrganization(c)
      const locationId = c.req.param('id')
      const rows = yield* database.query((db) =>
        db
          .select()
          .from(locations)
          .where(and(eq(locations.organizationId, organization.id), eq(locations.id, locationId)))
          .limit(1),
      )
      const location = rows[0]
      if (!location) return yield* apiError(404, 'not_found', 'The record was not found.')

      const body = yield* readJsonObject(c)
      const name = 'name' in body ? (Predicate.isString(body.name) ? body.name.trim() : '') : location.name
      const address =
        'address' in body
          ? Predicate.isString(body.address) && body.address.trim()
            ? body.address.trim()
            : null
          : location.address

      if (!name) {
        return yield* apiError(422, 'validation_failed', 'Location is invalid.', { name: ["can't be blank"] })
      }
      if (name !== location.name) {
        const duplicate = yield* database.query((db) =>
          db
            .select()
            .from(locations)
            .where(and(eq(locations.organizationId, organization.id), eq(locations.name, name)))
            .limit(1),
        )
        if (duplicate[0]) {
          return yield* apiError(422, 'validation_failed', 'Location is invalid.', { name: ['has already been taken'] })
        }
      }

      const nowIso = DateTime.formatIso(yield* DateTime.now)
      yield* database.query((db) =>
        db.update(locations).set({ name, address, updatedAt: nowIso }).where(eq(locations.id, location.id)),
      )

      const data: Schemas['Location'] = { id: location.id, name, address }
      return c.json({ data })
    }),
  ),
)
