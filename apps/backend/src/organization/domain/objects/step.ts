import { Effect } from 'effect'
import { Database } from '../../db/client.ts'
import {
  type ObjectDefinitionRow,
  type ObjectRecordRow,
  objectRecords,
  type StoredAction,
  type StoredField,
  type StoredValues,
} from '../../db/schema.ts'
import { isEntry, requireRules } from './rows.ts'

export interface Moment {
  nowIso: string
  today: string
}

export const pickFields = (fields: readonly StoredField[], ids: readonly string[]): StoredField[] =>
  ids.flatMap((id) => fields.find((field) => field.id === id) ?? [])

export function applySets(
  values: StoredValues,
  fields: readonly StoredField[],
  { sets }: Pick<StoredAction, 'sets'>,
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

export const sameValues = (a: StoredValues, b: StoredValues): boolean =>
  [...new Set([...Object.keys(a), ...Object.keys(b)])].every((id) => JSON.stringify(a[id]) === JSON.stringify(b[id]))

export const saveValues = Effect.fn('Objects.saveValues')(function* (
  definition: ObjectDefinitionRow,
  row: ObjectRecordRow,
  values: StoredValues,
  nowIso: string,
) {
  yield* requireRules(definition, values, row.id)
  const change = { values, name: definition.name, fields: definition.fields, updatedAt: nowIso }
  const database = yield* Database
  yield* database.query((db) => db.update(objectRecords).set(change).where(isEntry(row)))
  return { ...row, ...change }
})
