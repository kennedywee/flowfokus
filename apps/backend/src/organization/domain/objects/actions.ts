import type { Permission } from '@flowfokus/api'
import { Effect } from 'effect'
import { apiError } from '../../../http/errors.ts'
import { transact } from '../../db/client.ts'
import type { StoredAction, StoredField } from '../../db/schema.ts'
import { runSavedAutomations } from './automations.ts'
import { readEntryValues } from './entries.ts'
import { fitsFilter } from './logic.ts'
import { requireEntry, serializeOne } from './rows.ts'
import { applySets, type Moment, sameValues, saveValues } from './step.ts'

function askedFields(fields: readonly StoredField[], { asks }: StoredAction): StoredField[] {
  return asks.flatMap((id) => {
    const field = fields.find((candidate) => candidate.id === id)
    return field ? [{ ...field, required: field.required || field.kind !== 'checkbox' }] : []
  })
}

export const runEntryAction = Effect.fn('Objects.runEntryAction')(function* (
  organizationId: string,
  target: { id: string; entryId: string; actionId: string },
  body: Record<string, unknown>,
  { permissions, ...moment }: Moment & { permissions: readonly Permission[] },
) {
  const { definition, row } = yield* requireEntry(organizationId, target.id, target.entryId)
  const action = definition.actions.find(({ id }) => id === target.actionId)
  if (!action) return yield* apiError(404, 'not_found', 'The record was not found.')
  if (!fitsFilter(action.when, row.values)) {
    return yield* apiError(409, 'action_unavailable', `${action.label} is not available for this entry now.`)
  }
  const { fields } = definition
  const asked = yield* readEntryValues({ organizationId, fields: askedFields(fields, action) }, body.values)
  const values = applySets({ ...row.values, ...asked }, fields, action, moment.today)
  const saved = yield* saveValues(definition, row, values, moment.nowIso)
  const last = sameValues(values, row.values) ? saved : yield* runSavedAutomations(definition, saved, 'changed', moment)
  return yield* serializeOne(definition, last, permissions)
}, transact)
