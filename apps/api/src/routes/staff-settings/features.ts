import type { Schemas } from '@flowfokus/api'
import { and, eq, isNull } from 'drizzle-orm'
import { DateTime, Effect, Predicate } from 'effect'
import { Hono } from 'hono'
import { Database } from '../../db/client.ts'
import { features, organizationMemberships, users } from '../../db/schema.ts'
import { FEATURE_LIST, isKnownFeatureKey, loadFeatureList } from '../../domain/serializers/index.ts'
import type { AppContext } from '../../env.ts'
import { formatActorName, getStaffOrganization, requirePermission, requireStaff } from '../../http/auth.ts'
import { apiError } from '../../http/errors.ts'
import { readJsonObject } from '../../http/idempotency.ts'
import { effectHandler } from '../../http/runtime.ts'

export const staffFeatureRoutes = new Hono<AppContext>()

staffFeatureRoutes.get(
  '/features',
  requireStaff,
  requirePermission('features:manage'),
  effectHandler((c) =>
    Effect.gen(function* () {
      const organization = yield* getStaffOrganization(c)
      const featureList = yield* loadFeatureList(organization.id)
      const response: Schemas['DeveloperFeaturesResponse'] = {
        data: { workos_organization_id: organization.workosId, features: featureList },
      }
      return c.json(response)
    }),
  ),
)

staffFeatureRoutes.patch(
  '/features/:key',
  requireStaff,
  requirePermission('features:manage'),
  effectHandler((c) =>
    Effect.gen(function* () {
      const key = c.req.param('key')
      if (!isKnownFeatureKey(key)) return yield* apiError(404, 'not_found', 'The record was not found.')

      const body = yield* readJsonObject(c)
      const state = body.state
      if (state !== 'off' && state !== 'labs' && state !== 'on') {
        return yield* apiError(422, 'validation_failed', 'Feature is invalid.', {
          state: ['is not included in the list'],
        })
      }

      const database = yield* Database
      const organization = yield* getStaffOrganization(c)
      const nowIso = DateTime.formatIso(yield* DateTime.now)
      const existing = yield* database.query((db) =>
        db
          .select()
          .from(features)
          .where(and(eq(features.organizationId, organization.id), eq(features.key, key)))
          .limit(1),
      )

      if (existing[0]) {
        const current = existing[0]
        yield* database.query((db) =>
          db
            .update(features)
            .set({
              state,
              enabled: state === 'labs' ? current.enabled : false,
              updatedAt: nowIso,
            })
            .where(eq(features.id, current.id)),
        )
      } else {
        yield* database.query((db) =>
          db.insert(features).values({
            id: crypto.randomUUID(),
            organizationId: organization.id,
            key,
            state,
            enabled: false,
            createdAt: nowIso,
            updatedAt: nowIso,
          }),
        )
      }

      const featureList = yield* loadFeatureList(organization.id)
      const response: Schemas['DeveloperFeaturesResponse'] = {
        data: { workos_organization_id: organization.workosId, features: featureList },
      }
      return c.json(response)
    }),
  ),
)

staffFeatureRoutes.patch(
  '/labs/:key',
  requireStaff,
  requirePermission('settings:manage'),
  effectHandler((c) =>
    Effect.gen(function* () {
      const key = c.req.param('key')
      if (!isKnownFeatureKey(key)) return yield* apiError(404, 'not_found', 'The record was not found.')

      const body = yield* readJsonObject(c)
      if (!Predicate.isBoolean(body.enabled)) {
        return yield* apiError(400, 'bad_request', 'enabled must be true or false.')
      }

      const database = yield* Database
      const organization = yield* getStaffOrganization(c)
      const existing = yield* database.query((db) =>
        db
          .select()
          .from(features)
          .where(and(eq(features.organizationId, organization.id), eq(features.key, key), eq(features.state, 'labs')))
          .limit(1),
      )
      const current = existing[0]
      if (!current) {
        return yield* apiError(404, 'not_found', 'The record was not found.')
      }

      const enabled = body.enabled
      const nowIso = DateTime.formatIso(yield* DateTime.now)
      yield* database.query((db) =>
        db.update(features).set({ enabled, updatedAt: nowIso }).where(eq(features.id, current.id)),
      )

      const data: Schemas['LabsFeature'] = {
        key,
        name: FEATURE_LIST[key].name,
        description: FEATURE_LIST[key].description,
        enabled,
      }
      return c.json({ data })
    }),
  ),
)

staffFeatureRoutes.get(
  '/hosts',
  requireStaff,
  requirePermission('programs:read'),
  effectHandler((c) =>
    Effect.gen(function* () {
      const database = yield* Database
      const organization = yield* getStaffOrganization(c)
      const rows = yield* database.query((db) =>
        db
          .select({ membership: organizationMemberships, user: users })
          .from(organizationMemberships)
          .innerJoin(users, eq(users.id, organizationMemberships.userId))
          .where(
            and(
              eq(organizationMemberships.organizationId, organization.id),
              eq(organizationMemberships.status, 'active'),
              isNull(organizationMemberships.workosDeletedAt),
            ),
          ),
      )

      const data = rows
        .map(({ membership, user }) => ({ id: membership.id, name: formatActorName(user) }))
        .sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()) || a.id.localeCompare(b.id))

      return c.json({ data })
    }),
  ),
)
