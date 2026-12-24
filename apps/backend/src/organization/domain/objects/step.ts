import { Effect } from 'effect'
import { Database } from '../../db/client.ts'
import {
  type MetaobjectDefinitionRow,
  type MetaobjectEntryRow,
  metaobjectEntries,
  type StoredAction,
  type StoredField,
  type StoredValues,
} from '../../db/schema.ts'
import { recordEntryEvent, type Save } from '../events/index.ts'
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

export const listChanged = (a: StoredValues, b: StoredValues): string[] =>
  [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((id) => JSON.stringify(a[id]) !== JSON.stringify(b[id]))

export const sameValues = (a: StoredValues, b: StoredValues): boolean => listChanged(a, b).length === 0

export const saveValues = Effect.fn('Objects.saveValues')(function* (
  definition: MetaobjectDefinitionRow,
  row: MetaobjectEntryRow,
  values: StoredValues,
  save: Save,
) {
  yield* requireRules(definition, values, row.id)
  const change = { values, name: definition.name, fields: definition.fields, updatedAt: save.nowIso }
  const database = yield* Database
  yield* database.query((db) => db.update(metaobjectEntries).set(change).where(isEntry(row)))
  const changedFields = listChanged(row.values, values)
  if (changedFields.length > 0) yield* recordEntryEvent(definition, row.id, { type: 'entry.updated', changedFields }, save)
  return { ...row, ...change }
})
