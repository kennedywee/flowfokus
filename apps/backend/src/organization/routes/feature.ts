import type { Schemas } from '@flowfokus/api'
import { Effect } from 'effect'
import { isFeatureInEffect } from '../../directory/features.ts'
import { apiError } from '../../http/errors.ts'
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
