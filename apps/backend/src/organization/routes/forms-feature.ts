import { Effect } from 'effect'
import { isFeatureInEffect } from '../../directory/features.ts'
import { apiError } from '../../http/errors.ts'
import { loadLiveForms } from '../domain/forms/index.ts'
import { effectMiddleware } from '../runtime.ts'

export const requireFormsFeature = effectMiddleware((c) =>
  isFeatureInEffect(c.env.caller.organization.id, 'forms').pipe(
    Effect.filterOrFail(
      (inEffect) => inEffect,
      () => apiError(404, 'not_found', 'The record was not found.'),
    ),
    Effect.asVoid,
  ),
)

export const detectForms = effectMiddleware((c) =>
  Effect.gen(function* () {
    const { id } = c.env.caller.organization
    const forms = yield* loadLiveForms(id)
    c.set('asksForms', forms.some((form) => form.asked !== 'never') && (yield* isFeatureInEffect(id, 'forms')))
  }),
)
