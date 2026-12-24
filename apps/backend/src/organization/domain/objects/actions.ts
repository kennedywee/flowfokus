import type { Permission } from '@flowfokus/api'
import { Effect, Predicate } from 'effect'
import type { OrganizationRow } from '../../../directory/schema.ts'
import { apiError } from '../../../http/errors.ts'
import { transact } from '../../db/client.ts'
import type { StoredAction, StoredField, StoredValues } from '../../db/schema.ts'
import { decideThen } from '../decisions/index.ts'
import { byMember, byStaff } from '../events/index.ts'
import { runSavedAutomations } from './automations.ts'
import {
  decide,
  type Decision,
  loadFacts,
  loadLiveCode,
  requireRealRecords,
  usesCode,
} from './decide.ts'
import { runEventAutomations } from './events.ts'
import { readEntryValues } from './insert.ts'
import { fitsFilter } from './logic.ts'
import { invalidValues, requireEntry, serializeOne } from './rows.ts'
import { setRecordValues } from './screens.ts'
import { listSales, requireUnsold, sell } from './sell.ts'
import { applySets, type Moment, pickFields, sameValues, saveValues } from './step.ts'

interface Target {
  id: string
  entryId: string
  actionId: string
}
export type RunOptions = Moment & { permissions: readonly Permission[]; organization: OrganizationRow; userId: string }

export function askedFields(fields: readonly StoredField[], { asks }: StoredAction): StoredField[] {
  return pickFields(fields, asks).map((field) => ({ ...field, required: field.required || field.kind !== 'checkbox' }))
}

const readStep = Effect.fnUntraced(function* (organizationId: string, target: Target, body: Record<string, unknown>) {
  const { definition, row } = yield* requireEntry(organizationId, target.id, target.entryId)
  const action = definition.actions.find(({ id }) => id === target.actionId)
  if (!action) return yield* apiError(404, 'not_found', 'The record was not found.')
  if (!fitsFilter(action.when, row.values)) {
    return yield* apiError(409, 'action_unavailable', `${action.label} is not available for this entry now.`)
  }
  yield* requireUnsold(action, row.values)
  const answers = yield* readEntryValues({ organizationId, fields: askedFields(definition.fields, action) }, body.values)
  return { definition, row, action, answers }
})

type Step = Effect.Success<ReturnType<typeof readStep>>

function decideValues({ definition, row, action, answers }: Step, decision: Decision | null, today: string): StoredValues {
  const decided = { ...row.values, ...answers, ...decision?.values }
  for (const id of decision?.emptied ?? []) delete decided[id]
  return applySets(decided, definition.fields, action, today)
}

const updateRecords = Effect.fnUntraced(function* ({ definition, action }: Step, values: StoredValues, options: RunOptions) {
  for (const { record, field, from } of action.updates ?? []) {
    const id = values[record]
    const screen = definition.fields.find((candidate) => candidate.id === record)?.reference_target
    if (!screen || !Predicate.isString(id)) return yield* invalidValues({ [record]: ['is needed for this action'] })
    const target = { organizationId: definition.organizationId, permissions: options.permissions, screen, id }
    yield* setRecordValues(target, { [field]: values[from] }, options)
  }
})

const saveStep = Effect.fnUntraced(function* (step: Step, decision: Decision | null, locationId: string, options: RunOptions) {
  const { definition, row, action } = step
  const { permissions, organization, userId, ...moment } = options
  const seller = { organization, userId, locationId, nowIso: moment.nowIso }
  const { values, paidSaleId } = yield* sell(action, decideValues(step, decision, moment.today), seller)
  const saved = yield* saveValues(definition, row, values, { actor: byStaff(userId), nowIso: moment.nowIso })
  yield* updateRecords(step, values, options)
  const last = sameValues(values, row.values) ? saved : yield* runSavedAutomations(definition, saved, 'changed', moment)
  if (paidSaleId === null) return yield* serializeOne(definition, last, permissions)
  // WHY: These automations can change this same entry, so they run after its own save, and the answer shows the result.
  yield* runEventAutomations(organization, { kind: 'sale.paid', saleId: paidSaleId }, moment.nowIso)
  const { row: latest } = yield* requireEntry(organization.id, definition.id, row.id)
  return yield* serializeOne(definition, latest, permissions)
})

// WHY: Other requests run while the code runs, so its decision only counts if the entry and the app are still the same.
const isSameStep = (before: Step, now: Step): boolean =>
  sameValues(before.row.values, now.row.values) &&
  before.row.updatedAt === now.row.updatedAt &&
  before.definition.updatedAt === now.definition.updatedAt

const decideStep = Effect.fnUntraced(function* (step: Step, options: RunOptions) {
  const { action, definition, row, answers } = step
  if (!usesCode(action)) return null
  const { fields } = definition
  const loaded = yield* transact(
    Effect.gen(function* () {
      const source = yield* loadLiveCode(definition.organizationId, definition.appId)
      const facts = yield* loadFacts(action, options, { fields, values: { ...row.values, ...answers } })
      return { source, facts }
    }),
  )
  if (loaded.source === null) return yield* apiError(404, 'not_found', 'The record was not found.')
  const entry = Object.fromEntries(Object.entries(row.values).filter(([id]) => fields.some((field) => field.id === id)))
  const input = { entry, answers, today: options.today, ...loaded.facts }
  return yield* decide(definition.organizationId, { source: loaded.source, fields, action, permissions: options.permissions }, input)
})

// WHY: The app page decides which actions a member can run. This checks again that the entry is theirs, inside the same save.
export const runMemberAction = Effect.fn('Objects.runMemberAction')(function* (
  organizationId: string,
  { memberId, memberField, ...target }: Target & { memberId: string; memberField: string },
  body: Record<string, unknown>,
  options: Moment,
) {
  const { row } = yield* requireEntry(organizationId, target.id, target.entryId)
  if (row.values[memberField] !== memberId) return yield* apiError(404, 'not_found', 'The record was not found.')
  const step = yield* readStep(organizationId, target, body)
  const save = { actor: byMember(memberId), nowIso: options.nowIso }
  const saved = yield* saveValues(step.definition, step.row, decideValues(step, null, options.today), save)
  if (!sameValues(saved.values, step.row.values)) yield* runSavedAutomations(step.definition, saved, 'changed', options)
})

// WHY: Code runs outside a transaction, and a sale asks the person for a location. So neither can be one of several changes.
export const runPlainAction = Effect.fnUntraced(function* (organizationId: string, target: Target, body: Record<string, unknown>, options: RunOptions) {
  const step = yield* readStep(organizationId, target, body)
  const { action } = step
  if (action.sale || usesCode(action)) {
    return yield* apiError(422, 'validation_failed', `${action.label} can only run by itself.`)
  }
  return yield* saveStep(step, null, '', options)
})

export const runEntryAction = Effect.fn('Objects.runEntryAction')(function* (
  organizationId: string,
  target: Target,
  body: Record<string, unknown>,
  options: RunOptions,
) {
  const read = readStep(organizationId, target, body)
  const locationId = Predicate.isString(body.location_id) ? body.location_id : ''
  const before = yield* transact(read)
  if (before.action.sale && !options.permissions.includes('purchases:create')) {
    return yield* apiError(403, 'forbidden', 'This action needs the purchases:create permission.')
  }
  const decision = yield* decideStep(before, options)
  const save = Effect.gen(function* () {
    const now = yield* read
    if (!isSameStep(before, now)) {
      return yield* apiError(409, 'version_conflict', 'This entry changed at the same time. Try again.')
    }
    if (decision && usesCode(now.action)) yield* requireRealRecords(organizationId, now.definition.fields, now.action, decision)
    return yield* saveStep(now, decision, locationId, options)
  })
  const { organization, permissions } = options
  const asked = listSales(before.action, decideValues(before, decision, options.today))
  return yield* decideThen({ organization, moment: options, showCause: permissions.includes('settings:manage'), asked }, save)
})
