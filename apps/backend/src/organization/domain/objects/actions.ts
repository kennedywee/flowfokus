import type { Permission } from '@flowfokus/api'
import { eq } from 'drizzle-orm'
import { Effect } from 'effect'
import { apiError } from '../../../http/errors.ts'
import { Database, transact } from '../../db/client.ts'
import { objectRecords, type StoredAction, type StoredField, type StoredValues } from '../../db/schema.ts'
import { readEntryValues, requireEntry, requireRules, serializeOne } from './entries.ts'
import { fitsFilter } from './logic.ts'

function askedFields(fields: readonly StoredField[], { asks }: StoredAction): StoredField[] {
  return asks.flatMap((id) => {
    const field = fields.find((candidate) => candidate.id === id)
    return field ? [{ ...field, required: field.required || field.kind !== 'checkbox' }] : []
  })
}

function applySets(
  values: StoredValues,
  fields: readonly StoredField[],
  { sets }: StoredAction,
  today: string,
): StoredValues {
  const next = { ...values }
  for (const { field: id, value } of sets) {
    const isDate = fields.some((field) => field.id === id && field.kind === 'date')
    if (value === null) delete next[id]
    else next[id] = isDate ? today : value
  }
  return next
}

export const runEntryAction = Effect.fn('Objects.runEntryAction')(function* (
  organizationId: string,
  target: { id: string; entryId: string; actionId: string },
  body: Record<string, unknown>,
  { permissions, nowIso, today }: { permissions: readonly Permission[]; nowIso: string; today: string },
) {
  const { definition, row } = yield* requireEntry(organizationId, target.id, target.entryId)
  const action = definition.actions.find(({ id }) => id === target.actionId)
  if (!action) return yield* apiError(404, 'not_found', 'The record was not found.')
  if (!fitsFilter(action.when, row.values)) {
    return yield* apiError(409, 'action_unavailable', `${action.label} is not available for this entry now.`)
  }
  const { fields } = definition
  const asked = yield* readEntryValues({ organizationId, fields: askedFields(fields, action) }, body.values)
  const values = applySets({ ...row.values, ...asked }, fields, action, today)
  yield* requireRules(definition, values, row.id)
  const change = { values, name: definition.name, fields, updatedAt: nowIso }
  const database = yield* Database
  yield* database.query((db) => db.update(objectRecords).set(change).where(eq(objectRecords.id, row.id)))
  return yield* serializeOne(definition, { ...row, ...change }, permissions)
}, transact)
