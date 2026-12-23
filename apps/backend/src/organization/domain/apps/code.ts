import type { Permission } from '@flowfokus/api'
import { DateTime, Effect, Predicate } from 'effect'
import { apiError } from '../../../http/errors.ts'
import { dayInTimeZone } from '../../../http/time.ts'
import { AppCode } from '../../../sandbox/service.ts'
import type { StoredManifest } from '../../db/schema.ts'
import { checkValues } from '../forms/values.ts'
import { decide, listAvailable, nameOf, requireCodeFeature, requireRealRecords, usesCode } from '../objects/index.ts'
import { toStoredFields } from './fields.ts'
import { readManifest } from './manifest.ts'
import { drawScreen } from './screens.ts'

// WHY: Code can keep values between runs. A test run in a sandbox of its own never sees the entries of a real one.
const testScope = (organizationId: string) => `${organizationId}:test`

const codeActions = ({ objects }: StoredManifest) => objects.flatMap(({ actions = [] }) => actions.filter(usesCode))

const screensOf = ({ pages }: StoredManifest) =>
  new Set(pages.flatMap(({ blocks }) => blocks.flatMap((block) => (block.kind === 'screen' ? [block.draw] : []))))

const wrong = (path: string, problem: string) =>
  apiError(422, 'validation_failed', 'The app would not work like this.', { [path]: [problem] })

export const requireWorkingCode = Effect.fn('Apps.requireWorkingCode')(function* (organizationId: string, raw: unknown) {
  const read = readManifest(raw)
  if (!read.ok || read.manifest.code === undefined) return
  yield* requireCodeFeature(organizationId)
  const answer = yield* (yield* AppCode).run({ scope: testScope(organizationId), reads: [], source: read.manifest.code, action: null, input: null })
  if (!answer.ok) return yield* wrong('code', `does not run: ${answer.reason}`)
  const known = Array.isArray(answer.value) ? answer.value : []
  const missing = codeActions(read.manifest).find(({ id }) => !known.includes(id))
  if (missing) return yield* wrong('code', `has no function for the action ${missing.id}`)
  // WHY: A screen of a new app has no entries yet, so the code must draw that too.
  const today = dayInTimeZone(yield* DateTime.now, 'UTC')
  for (const draw of screensOf(read.manifest)) {
    if (!known.includes(draw)) return yield* wrong('code', `has no function for the screen ${draw}`)
    const screen = yield* drawScreen({ scope: testScope(organizationId), permissions: [], today }, { source: read.manifest.code, draw }, [])
    if (!screen.ok) return yield* wrong('code', `does not draw ${draw} without entries: ${screen.reason}`)
  }
})

export const tryAction = Effect.fn('Apps.tryAction')(function* (
  { organizationId, today }: { organizationId: string; today: string },
  manifest: StoredManifest,
  sample: { object_type: string; action: string; values: unknown; answers: unknown; prices?: readonly { id: string }[] },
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
  const prices = action.code.reads.includes('prices') ? (sample.prices ?? []) : undefined
  const input = { entry: entry.values, answers: answers.values, today, ...(prices && { prices }) }
  const decision = yield* decide(testScope(organizationId), { source: manifest.code, fields, action }, input).pipe(
    Effect.catchIf(
      (error) => Predicate.isTagged(error, 'ApiError') && error.code === 'action_refused',
      (error) => Effect.succeed({ refused: 'message' in error ? error.message : '' }),
    ),
  )
  if ('refused' in decision) return decision
  const samples = new Set<unknown>(prices?.map(({ id }) => id))
  const real = Object.fromEntries(Object.entries(decision.values).filter(([, value]) => !samples.has(value)))
  yield* requireRealRecords(organizationId, fields, action, { ...decision, values: real })
  return { set: decision.values, emptied: decision.emptied }
})

export const tryScreen = Effect.fn('Apps.tryScreen')(function* (
  caller: { organizationId: string; permissions: readonly Permission[]; today: string },
  manifest: StoredManifest,
  sample: { object_type: string; draw: string; entries: readonly unknown[] },
) {
  const object = manifest.objects.find(({ type }) => type === sample.object_type)
  const uses = manifest.pages.some(({ blocks }) =>
    blocks.some((block) => block.kind === 'screen' && block.draw === sample.draw && block.object_type === sample.object_type),
  )
  if (!object || !uses || manifest.code === undefined) return yield* wrong('draw', 'is not a screen of this object')
  const fields = toStoredFields(object.fields)
  const checked = sample.entries.map((values) => checkValues(fields.map((field) => ({ ...field, required: false })), values))
  const bad = checked.findIndex(({ errors }) => Object.keys(errors).length > 0)
  if (bad >= 0) return yield* apiError(422, 'answers_invalid', `Sample entry ${bad + 1} is not valid.`, checked[bad]?.errors)
  yield* requireCodeFeature(caller.organizationId)
  const entries = checked.map(({ values }, index) => ({
    id: `sample-${index + 1}`,
    display_name: nameOf({ fields }, values, `sample-${index + 1}`),
    values,
    references: {},
    available_actions: listAvailable(object.actions ?? [], values),
  }))
  const screen = yield* drawScreen({ ...caller, scope: testScope(caller.organizationId) }, { source: manifest.code, draw: sample.draw }, entries)
  return screen.ok ? { nodes: screen.nodes } : { problem: screen.reason }
})
