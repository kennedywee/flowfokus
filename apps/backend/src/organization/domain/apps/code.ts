import type { Permission } from '@flowfokus/api'
import { Effect, Predicate } from 'effect'
import { apiError } from '../../../http/errors.ts'
import { AppCode } from '../../../sandbox/service.ts'
import type { StoredManifest } from '../../db/schema.ts'
import { checkValues } from '../forms/values.ts'
import { decide, loadFacts, requireCodeFeature, requireRealRecords, usesCode } from '../objects/index.ts'
import { toStoredFields } from './fields.ts'
import { readManifest } from './manifest.ts'

const codeActions = ({ objects }: StoredManifest) => objects.flatMap(({ actions = [] }) => actions.filter(usesCode))

const wrong = (path: string, problem: string) =>
  apiError(422, 'validation_failed', 'The app would not work like this.', { [path]: [problem] })

export const requireWorkingCode = Effect.fn('Apps.requireWorkingCode')(function* (organizationId: string, raw: unknown) {
  const read = readManifest(raw)
  if (!read.ok || read.manifest.code === undefined) return
  yield* requireCodeFeature(organizationId)
  const answer = yield* (yield* AppCode).run({ scope: organizationId, reads: [], source: read.manifest.code, action: null, input: null })
  if (!answer.ok) return yield* wrong('code', `does not run: ${answer.reason}`)
  const known = Array.isArray(answer.value) ? answer.value : []
  const missing = codeActions(read.manifest).find(({ id }) => !known.includes(id))
  if (missing) return yield* wrong('code', `has no function for the action ${missing.id}`)
})

export const tryAction = Effect.fn('Apps.tryAction')(function* (
  { organizationId, permissions, today }: { organizationId: string; permissions: readonly Permission[]; today: string },
  manifest: StoredManifest,
  sample: { object_type: string; action: string; values: unknown; answers: unknown },
) {
  const object = manifest.objects.find(({ type }) => type === sample.object_type)
  const action = object?.actions?.filter(usesCode).find(({ id }) => id === sample.action)
  if (!object || !action || manifest.code === undefined) return yield* wrong('action', 'is not an action with code')
  const fields = toStoredFields(object.fields)
  const optional = fields.map((field) => ({ ...field, required: false }))
  const entry = checkValues(optional, sample.values)
  const answers = checkValues(optional.filter(({ id }) => action.asks.includes(id)), sample.answers)
  const problems = { ...entry.errors, ...answers.errors }
  if (Object.keys(problems).length > 0) return yield* apiError(422, 'answers_invalid', 'The sample is not valid.', problems)
  yield* requireCodeFeature(organizationId)
  const facts = yield* loadFacts(organizationId, action, permissions)
  const input = { entry: entry.values, answers: answers.values, today, ...facts }
  const decision = yield* decide(organizationId, { source: manifest.code, fields, action }, input).pipe(
    Effect.catchIf(
      (error) => Predicate.isTagged(error, 'ApiError') && error.code === 'action_refused',
      (error) => Effect.succeed({ refused: 'message' in error ? error.message : '' }),
    ),
  )
  if ('refused' in decision) return decision
  yield* requireRealRecords(organizationId, fields, action, decision)
  return { set: decision.values, emptied: decision.emptied }
})
