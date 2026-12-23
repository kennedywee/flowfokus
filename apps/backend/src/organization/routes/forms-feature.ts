import { Effect } from 'effect'
import { isFeatureInEffect } from '../../directory/features.ts'
import { loadLiveForms } from '../domain/forms/index.ts'
import { effectMiddleware } from '../runtime.ts'
import { requireFeature } from './feature.ts'

export const requireFormsFeature = requireFeature('forms')

export const detectForms = effectMiddleware((c) =>
  Effect.gen(function* () {
    const { id } = c.env.caller.organization
    c.set('hasForms', (yield* loadLiveForms(id)).length > 0 && (yield* isFeatureInEffect(id, 'forms')))
  }),
)
