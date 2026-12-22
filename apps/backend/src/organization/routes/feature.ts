import type { Schemas } from '@flowfokus/api'
import { Effect } from 'effect'
import { isFeatureInEffect } from '../../directory/features.ts'
import { apiError } from '../../http/errors.ts'
import { requireObject } from '../domain/objects/index.ts'
import { effectMiddleware } from '../runtime.ts'

export const requireFeature = (key: Schemas['FeatureKey']) =>
  effectMiddleware((c) =>
    isFeatureInEffect(c.env.caller.organization.id, key).pipe(
      Effect.filterOrFail(
        (inEffect) => inEffect,
        () => apiError(404, 'not_found', 'The record was not found.'),
      ),
      Effect.asVoid,
    ),
  )

export const requireEntryFeature = effectMiddleware((c) =>
  Effect.gen(function* () {
    const { id } = c.env.caller.organization
    const { definition } = yield* requireObject(id, c.req.param('id') ?? '')
    if (!(yield* isFeatureInEffect(id, definition.appId ? 'apps' : 'objects'))) {
      return yield* apiError(404, 'not_found', 'The record was not found.')
    }
  }),
)
