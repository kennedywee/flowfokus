import type { Schemas } from '@flowfokus/api'
import { and, eq } from 'drizzle-orm'
import { DateTime, Effect, Predicate } from 'effect'
import { Hono } from 'hono'
import { Directory } from '../../directory/client.ts'
import { FEATURE_LIST, isKnownFeatureKey, loadFeatureList } from '../../directory/features.ts'
import { features } from '../../directory/schema.ts'
import { loadActiveStaff } from '../../directory/staff.ts'
import { apiError } from '../../http/errors.ts'
import { readJsonObject } from '../../http/idempotency.ts'
import { getStaff, requirePermission } from '../auth.ts'
import { effectHandler, type GatewayContext } from '../runtime.ts'

export const featureRoutes = new Hono<GatewayContext>()

featureRoutes.get(
  '/features',
  requirePermission('features:manage'),
  effectHandler((c) =>
    Effect.gen(function* () {
      const { organization } = yield* getStaff(c)
      const featureList = yield* loadFeatureList(organization.id)
      const response: Schemas['DeveloperFeaturesResponse'] = {
        data: { workos_organization_id: organization.workosId, features: featureList },
      }
      return c.json(response)
    }),
  ),
)

featureRoutes.patch(
  '/features/:key',
  requirePermission('features:manage'),
  effectHandler((c) =>
    Effect.gen(function* () {
      const { organization } = yield* getStaff(c)
      const key = c.req.param('key')
      if (!isKnownFeatureKey(key)) return yield* apiError(404, 'not_found', 'The record was not found.')

      const body = yield* readJsonObject(c)
      const state = body.state
      if (state !== 'off' && state !== 'labs' && state !== 'on') {
        return yield* apiError(422, 'validation_failed', 'Feature is invalid.', {
          state: ['is not included in the list'],
        })
      }

      const directory = yield* Directory
      const nowIso = DateTime.formatIso(yield* DateTime.now)
      const existing = yield* directory.query((db) =>
        db
          .select()
          .from(features)
          .where(and(eq(features.organizationId, organization.id), eq(features.key, key)))
          .limit(1),
      )

      if (existing[0]) {
        const current = existing[0]
        yield* directory.query((db) =>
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
        yield* directory.query((db) =>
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

featureRoutes.patch(
  '/labs/:key',
  requirePermission('settings:manage'),
  effectHandler((c) =>
    Effect.gen(function* () {
      const { organization } = yield* getStaff(c)
      const key = c.req.param('key')
      if (!isKnownFeatureKey(key)) return yield* apiError(404, 'not_found', 'The record was not found.')

      const body = yield* readJsonObject(c)
      if (!Predicate.isBoolean(body.enabled)) {
        return yield* apiError(400, 'bad_request', 'enabled must be true or false.')
      }

      const directory = yield* Directory
      const existing = yield* directory.query((db) =>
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
      yield* directory.query((db) =>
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

featureRoutes.get(
  '/hosts',
  requirePermission('programs:read'),
  effectHandler((c) =>
    Effect.gen(function* () {
      const { organization } = yield* getStaff(c)
      return c.json({ data: yield* loadActiveStaff(organization.id) })
    }),
  ),
)
