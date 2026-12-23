import type { Permission } from '@flowfokus/api'
import { Effect } from 'effect'
import { apiError } from '../../../http/errors.ts'
import { transact } from '../../db/client.ts'
import type { StoredAction, StoredField } from '../../db/schema.ts'
import { runSavedAutomations } from './automations.ts'
import {
  decide,
  type Decision,
  loadFacts,
  loadLiveCode,
  requireCodeFeature,
  requireRealRecords,
  usesCode,
} from './decide.ts'
import { readEntryValues } from './entries.ts'
import { fitsFilter } from './logic.ts'
import { requireEntry, serializeOne } from './rows.ts'
import { applySets, type Moment, sameValues, saveValues } from './step.ts'

interface Target {
  id: string
  entryId: string
  actionId: string
}
type Options = Moment & { permissions: readonly Permission[] }

function askedFields(fields: readonly StoredField[], { asks }: StoredAction): StoredField[] {
  return asks.flatMap((id) => {
    const field = fields.find((candidate) => candidate.id === id)
    return field ? [{ ...field, required: field.required || field.kind !== 'checkbox' }] : []
  })
}

const readStep = Effect.fnUntraced(function* (organizationId: string, target: Target, body: Record<string, unknown>) {
  const { definition, row } = yield* requireEntry(organizationId, target.id, target.entryId)
  const action = definition.actions.find(({ id }) => id === target.actionId)
  if (!action) return yield* apiError(404, 'not_found', 'The record was not found.')
  if (!fitsFilter(action.when, row.values)) {
    return yield* apiError(409, 'action_unavailable', `${action.label} is not available for this entry now.`)
  }
  const answers = yield* readEntryValues({ organizationId, fields: askedFields(definition.fields, action) }, body.values)
  return { definition, row, action, answers }
})

type Step = Effect.Success<ReturnType<typeof readStep>>

const saveStep = Effect.fnUntraced(function* (
  { definition, row, action, answers }: Step,
  decision: Decision | null,
  { permissions, ...moment }: Options,
) {
  const decided = { ...row.values, ...answers, ...decision?.values }
  for (const id of decision?.emptied ?? []) delete decided[id]
  const values = applySets(decided, definition.fields, action, moment.today)
  const saved = yield* saveValues(definition, row, values, moment.nowIso)
  const last = sameValues(values, row.values) ? saved : yield* runSavedAutomations(definition, saved, 'changed', moment)
  return yield* serializeOne(definition, last, permissions)
})

// WHY: Other requests run while the code runs, so its decision only counts if the entry and the app are still the same.
const isSameStep = (before: Step, now: Step): boolean =>
  sameValues(before.row.values, now.row.values) &&
  before.row.updatedAt === now.row.updatedAt &&
  before.definition.updatedAt === now.definition.updatedAt

export const runEntryAction = Effect.fn('Objects.runEntryAction')(function* (
  organizationId: string,
  target: Target,
  body: Record<string, unknown>,
  options: Options,
) {
  const read = readStep(organizationId, target, body)
  const step = yield* transact(
    Effect.gen(function* () {
      const before = yield* read
      if (!usesCode(before.action)) return { done: yield* saveStep(before, null, options) }
      const source = yield* loadLiveCode(organizationId, before.definition.appId)
      return { before, source, action: before.action, facts: yield* loadFacts(organizationId, before.action, options.permissions) }
    }),
  )
  if ('done' in step) return step.done

  const { before, source, action, facts } = step
  yield* requireCodeFeature(organizationId)
  if (source === null) return yield* apiError(404, 'not_found', 'The record was not found.')
  const { fields } = before.definition
  const entry = Object.fromEntries(Object.entries(before.row.values).filter(([id]) => fields.some((field) => field.id === id)))
  const input = { entry, answers: before.answers, today: options.today, ...facts }
  const decision = yield* decide(organizationId, { source, fields, action }, input)
  return yield* transact(
    Effect.gen(function* () {
      const now = yield* read
      if (!isSameStep(before, now)) {
        return yield* apiError(409, 'version_conflict', 'This entry changed at the same time. Try again.')
      }
      yield* requireRealRecords(organizationId, fields, action, decision)
      return yield* saveStep(now, decision, options)
    }),
  )
})
