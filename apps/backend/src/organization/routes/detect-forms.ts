import { Effect } from 'effect'
import { loadLiveForms } from '../domain/forms/index.ts'
import { effectMiddleware } from '../runtime.ts'

export const detectForms = effectMiddleware((c) =>
  Effect.gen(function* () {
    const { id } = c.env.caller.organization
    c.set('hasForms', (yield* loadLiveForms(id)).length > 0)
  }),
)
