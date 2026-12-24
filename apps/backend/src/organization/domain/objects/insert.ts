import { and, eq } from 'drizzle-orm'
import { Effect, Predicate } from 'effect'
import { apiError } from '../../../http/errors.ts'
import { Database } from '../../db/client.ts'
import { type MetaobjectDefinitionRow, type MetaobjectEntryRow, metaobjectEntries } from '../../db/schema.ts'
import { recordEntryEvent, type Save } from '../events/index.ts'
import { checkValues } from '../forms/values.ts'
import { freeKey, isKey } from './keys.ts'
import { findMissingReferences, loadReferenceNames } from './references.ts'
import { invalidValues, nameOf, requireRules } from './rows.ts'

export const MAX_ENTRIES = 500

export const loadHandles = Effect.fnUntraced(function* (definition: MetaobjectDefinitionRow) {
  const database = yield* Database
  const rows = yield* database.query((db) =>
    db
      .select({ handle: metaobjectEntries.handle })
      .from(metaobjectEntries)
      .where(
        and(
          eq(metaobjectEntries.organizationId, definition.organizationId),
          eq(metaobjectEntries.definitionId, definition.id),
        ),
      ),
  )
  return new Set(rows.flatMap(({ handle }) => handle ?? []))
})

export const readEntryValues = Effect.fnUntraced(function* (
  definition: Pick<MetaobjectDefinitionRow, 'organizationId' | 'fields'>,
  raw: unknown,
) {
  if (raw !== undefined && (!Predicate.isObject(raw) || Array.isArray(raw))) {
    return yield* apiError(422, 'validation_failed', 'Entry is invalid.', { values: ['must be an object'] })
  }
  const { values, errors } = checkValues(definition.fields, raw)
  const names = yield* loadReferenceNames(definition.organizationId, definition.fields, [{ values }])
  const problems = { ...findMissingReferences(definition.fields, values, names), ...errors }
  if (Object.keys(problems).length === 0) return values
  return yield* invalidValues(problems)
})

export const checkHandle = Effect.fnUntraced(function* (raw: unknown, taken: ReadonlySet<string>) {
  if (isKey(raw) && !taken.has(raw)) return raw
  return yield* apiError(422, 'validation_failed', 'Entry is invalid.', {
    handle: [isKey(raw) ? 'is already taken' : 'can use up to 60 lowercase letters, digits, - and _'],
  })
})

export const insertEntry = Effect.fn('Objects.insertEntry')(function* (
  { definition, entries }: { definition: MetaobjectDefinitionRow; entries: number },
  raw: { values?: unknown; handle?: unknown },
  { nowIso, actor, recordedByUserId }: Save & { recordedByUserId: string | null },
) {
  if (entries >= MAX_ENTRIES) {
    return yield* apiError(422, 'validation_failed', `An object can have at most ${MAX_ENTRIES} entries.`)
  }
  const values = yield* readEntryValues(definition, raw.values)
  yield* requireRules(definition, values, null)
  const taken = yield* loadHandles(definition)
  const handle =
    raw.handle === undefined
      ? freeKey(nameOf(definition, values, 'entry'), 'entry', taken)
      : yield* checkHandle(raw.handle, taken)
  const row: MetaobjectEntryRow = {
    id: crypto.randomUUID(),
    organizationId: definition.organizationId,
    definitionId: definition.id,
    handle,
    name: definition.name,
    body: null,
    fields: definition.fields,
    values,
    recordedByUserId,
    archivedAt: null,
    createdAt: nowIso,
    updatedAt: nowIso,
  }
  const database = yield* Database
  yield* database.query((db) => db.insert(metaobjectEntries).values(row))
  yield* recordEntryEvent(definition, row.id, { type: 'entry.created' }, { nowIso, actor })
  return row
})
