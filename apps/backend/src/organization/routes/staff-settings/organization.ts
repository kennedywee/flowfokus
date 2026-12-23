import type { Schemas } from '@flowfokus/api'
import { and, eq } from 'drizzle-orm'
import { DateTime, Effect, Predicate } from 'effect'
import { Hono } from 'hono'
import { updateOrganization } from '../../../directory/organizations.ts'
import { Database } from '../../db/client.ts'
import { locations } from '../../db/schema.ts'
import { applyOrganizationSettings } from '../../domain/organization-settings.ts'
import { serializeStaffOrganization } from '../../domain/serializers/index.ts'
import { getStaff, requirePermission } from '../../auth.ts'
import { apiError } from '../../../http/errors.ts'
import { readJsonObject } from '../../../http/idempotency.ts'
import { type AppContext, effectHandler, jsonTransactionHandler } from '../../runtime.ts'

export const staffOrganizationRoutes = new Hono<AppContext>()

staffOrganizationRoutes.get(
  '/organization',
  effectHandler((c) =>
    Effect.gen(function* () {
      return c.json({ data: yield* serializeStaffOrganization(yield* getStaff(c)) })
    }),
  ),
)

staffOrganizationRoutes.patch(
  '/organization',
  requirePermission('settings:manage'),
  effectHandler((c) =>
    Effect.gen(function* () {
      const staff = yield* getStaff(c)
      const body = yield* readJsonObject(c)
      const nowIso = DateTime.formatIso(yield* DateTime.now)
      const directoryUpdates = yield* applyOrganizationSettings(staff.organization.id, body, nowIso)
      const organization = yield* updateOrganization(staff.organization.id, directoryUpdates, nowIso)
      return c.json({ data: yield* serializeStaffOrganization({ ...staff, organization }) })
    }),
  ),
)

staffOrganizationRoutes.post(
  '/locations',
  requirePermission('settings:manage'),
  jsonTransactionHandler((c, body) =>
    Effect.gen(function* () {
      const database = yield* Database
      const organization = c.env.caller.organization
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
  requirePermission('settings:manage'),
  jsonTransactionHandler((c, body) =>
    Effect.gen(function* () {
      const database = yield* Database
      const organization = c.env.caller.organization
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
