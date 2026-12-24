import type { Permission, Schemas } from '@flowfokus/api'
import { DateTime, Effect, Predicate } from 'effect'
import { apiError } from '../../../http/errors.ts'
import { dayInTimeZone } from '../../../http/time.ts'
import { AppCode } from '../../../sandbox/service.ts'
import type { StoredField, StoredManifest } from '../../db/schema.ts'
import { askCode, weekdayOf } from '../decisions/index.ts'
import { checkValues } from '../forms/values.ts'
import { decide, listAvailable, nameOf, requireRealRecords, usesCode } from '../objects/index.ts'
import { findRecordKind } from '../records/fields.ts'
import { toStoredFields } from './fields.ts'
import { readManifest } from './manifest.ts'
import { drawScreen } from './screens.ts'
import { requireWorkingViews } from './views.ts'

// WHY: Code can keep values between runs. A test run in a sandbox of its own never sees the entries of a real one.
const testScope = (organizationId: string) => `${organizationId}:test`

const codeActions = ({ objects }: StoredManifest) => objects.flatMap(({ actions = [] }) => actions.filter(usesCode))

const screensOf = ({ pages }: StoredManifest) =>
  pages.flatMap(({ blocks }) =>
    blocks.flatMap((block) => (block.kind === 'screen' ? [[block.draw, (block.reads ?? []).map(({ as }) => as)] as const] : [])),
  )

const wrong = (path: string, problem: string) =>
  apiError(422, 'validation_failed', 'The app would not work like this.', { [path]: [problem] })

export const requireWorkingCode = Effect.fn('Apps.requireWorkingCode')(function* (organizationId: string, raw: unknown) {
  const read = readManifest(raw)
  if (!read.ok) return
  const today = dayInTimeZone(yield* DateTime.now, 'UTC')
  yield* requireWorkingViews(organizationId, read.manifest, today)
  if (read.manifest.code === undefined) return
  const answer = yield* (yield* AppCode).run({ scope: testScope(organizationId), reads: [], source: read.manifest.code, action: null, input: null })
  if (!answer.ok) return yield* wrong('code', `does not run: ${answer.reason}`)
  const known = Array.isArray(answer.value) ? answer.value : []
  const missing = codeActions(read.manifest).find(({ id }) => !known.includes(id))
  if (missing) return yield* wrong('code', `has no function for the action ${missing.id}`)
  const unanswered = (read.manifest.decisions ?? []).find(({ id }) => !known.includes(id))
  if (unanswered) return yield* wrong('code', `has no function for the decision ${unanswered.id}`)
  // WHY: A screen of a new app has no entries yet, so the code must draw that too.
  for (const [draw, names] of screensOf(read.manifest)) {
    if (!known.includes(draw)) return yield* wrong('code', `has no function for the screen ${draw}`)
    const screen = yield* drawScreen({ scope: testScope(organizationId), permissions: [], today }, { source: read.manifest.code, draw }, [], Object.fromEntries(names.map((name) => [name, []])))
    if (!screen.ok) return yield* wrong('code', `does not draw ${draw} without entries: ${screen.reason}`)
  }
})

export const tryAction = Effect.fn('Apps.tryAction')(function* (
  { organizationId, today }: { organizationId: string; today: string },
  manifest: StoredManifest,
  sample: { object_type: string; action: string; values: unknown; answers: unknown; prices?: readonly { id: string }[]; members?: unknown },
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
  const prices = action.code.reads.includes('prices') ? (sample.prices ?? []) : undefined
  const members = action.code.reads.includes('members') ? (sample.members ?? {}) : undefined
  const input = {
    entry: entry.values,
    answers: answers.values,
    today,
    ...(prices && { prices }),
    ...(members ? { members: members as Record<string, never> } : {}),
  }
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

const SESSION_OF_BOOKING: StoredField = { id: 'session', label: 'Session', kind: 'text', required: false, highlight: false, options: [] }

const findShape = (manifest: StoredManifest, type: string) => {
  const kind = findRecordKind(type)
  if (kind) {
    const added = kind.record === 'session' || kind.record === 'booking' ? [] : (manifest.record_fields?.[kind.record] ?? [])
    const session = kind.record === 'booking' ? [SESSION_OF_BOOKING] : []
    return { fields: [...kind.fields, ...session, ...toStoredFields(added)], actions: [] }
  }
  const object = manifest.objects.find((candidate) => candidate.type === type)
  return object ? { fields: toStoredFields(object.fields), actions: object.actions ?? [] } : undefined
}

// WHY: Code gets each record as { id, name, values }, so an agent also sends its samples like that.
const valuesOf = (fields: readonly StoredField[], sample: unknown) => {
  if (!Predicate.isObject(sample) || !('values' in sample) || !Predicate.isObject(sample.values)) return sample
  const named = 'name' in sample && fields.some(({ id }) => id === 'name')
  return { ...(named && { name: sample.name }), ...sample.values }
}

const makeEntries = Effect.fnUntraced(function* (
  { fields, actions }: NonNullable<ReturnType<typeof findShape>>,
  samples: readonly unknown[],
  prefix: string,
) {
  const checked = samples.map((sample) => checkValues(fields.map((field) => ({ ...field, required: false })), valuesOf(fields, sample)))
  const bad = checked.findIndex(({ errors }) => Object.keys(errors).length > 0)
  if (bad >= 0) return yield* apiError(422, 'answers_invalid', `Sample entry ${bad + 1} is not valid.`, checked[bad]?.errors)
  return checked.map(({ values }, index) => ({
    id: `${prefix}-${index + 1}`,
    display_name: nameOf({ fields }, values, `${prefix}-${index + 1}`),
    values,
    references: {},
    available_actions: listAvailable(actions, values),
  }))
})

type Samples = Readonly<Record<string, readonly unknown[]>>

const makeRecords = Effect.fnUntraced(function* (manifest: StoredManifest, reads: readonly Schemas['AppRead'][], samples: Samples = {}) {
  const records: Record<string, Effect.Success<ReturnType<typeof makeEntries>>> = {}
  for (const { as, object_type: type } of reads) {
    const shape = findShape(manifest, type)
    records[as] = shape ? yield* makeEntries(shape, samples[as] ?? [], as) : []
  }
  return records
})

export const tryScreen = Effect.fn('Apps.tryScreen')(function* (
  caller: { organizationId: string; permissions: readonly Permission[]; today: string },
  manifest: StoredManifest,
  sample: { object_type: string; draw: string; entries: readonly unknown[]; records?: Samples },
) {
  const shape = findShape(manifest, sample.object_type)
  const block = manifest.pages
    .flatMap(({ blocks }) => blocks)
    .find((candidate) => candidate.kind === 'screen' && candidate.draw === sample.draw && candidate.object_type === sample.object_type)
  if (!shape || block?.kind !== 'screen' || manifest.code === undefined) return yield* wrong('draw', 'is not a screen of this object')
  const entries = yield* makeEntries(shape, sample.entries, 'sample')
  const records = yield* makeRecords(manifest, block.reads ?? [], sample.records)
  const screen = yield* drawScreen({ ...caller, scope: testScope(caller.organizationId) }, { source: manifest.code, draw: sample.draw }, entries, records)
  return screen.ok ? { nodes: screen.nodes } : { problem: screen.reason }
})

export const tryDecision = Effect.fn('Apps.tryDecision')(function* (
  { organizationId, today }: { organizationId: string; today: string },
  manifest: StoredManifest,
  sample: { decision: string; member: unknown; program?: unknown; session?: { date: string; time: string }; price?: unknown; records?: Samples },
) {
  const decision = manifest.decisions?.find(({ id }) => id === sample.decision)
  if (!decision || manifest.code === undefined) return yield* wrong('decision', 'is not a decision of this app')
  const makeOne = (type: string, values: unknown, id: string) =>
    Effect.map(makeEntries(findShape(manifest, type)!, [values], id), ([entry]) => ({ id, name: entry?.display_name ?? id, values: entry?.values ?? {} }))
  const booking = decision.asked === 'booking'
  const { date, time } = sample.session ?? { date: today, time: '09:00' }
  const records = yield* makeRecords(manifest, decision.reads, sample.records)
  const input = {
    member: yield* makeOne('$members', sample.member, 'member'),
    program: booking ? yield* makeOne('$programs', sample.program ?? {}, 'program') : null,
    session: booking ? { id: 'session', program: 'program', date, time, weekday: weekdayOf(date) } : null,
    price: booking ? null : ((sample.price ?? null) as Schemas['OfferedPrice'] | null),
    today,
    records: Object.fromEntries(
      Object.entries(records).map(([name, entries]) => [name, entries.map(({ id, display_name, values }) => ({ id, name: display_name, values }))]),
    ),
  }
  return yield* askCode(testScope(organizationId), { source: manifest.code, decision, input })
})
