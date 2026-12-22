import type { Schemas } from '@flowfokus/api'
import { and, eq, isNull } from 'drizzle-orm'
import { Effect, Predicate } from 'effect'
import { apiError } from '../../../http/errors.ts'
import { Database, transact } from '../../db/client.ts'
import { type ObjectDefinitionRow, type ObjectRecordRow, objectRecords, type StoredValues } from '../../db/schema.ts'
import { checkValues } from '../forms/values.ts'
import { requireObject } from './definitions.ts'
import { freeKey, isKey } from './keys.ts'

const MAX_ENTRIES = 500

function nameOf({ fields }: ObjectDefinitionRow, values: StoredValues, handle: string): string {
  const naming = fields.find(({ kind }) => kind === 'text')
  const value = naming && values[naming.id]
  return Predicate.isString(value) ? value : handle
}

function serializeEntry(definition: ObjectDefinitionRow, row: ObjectRecordRow): Schemas['ObjectEntry'] {
  const handle = row.handle ?? row.id
  const values = Object.fromEntries(
    definition.fields.flatMap(({ id }) => (row.values[id] === undefined ? [] : [[id, row.values[id]]])),
  )
  return {
    id: row.id,
    object_id: row.definitionId,
    handle,
    display_name: nameOf(definition, values, handle),
    values,
    created_at: row.createdAt,
    updated_at: row.updatedAt ?? row.createdAt,
    archived_at: row.archivedAt,
  }
}

const loadLiveRows = Effect.fn('Objects.loadLiveRows')(function* (definition: ObjectDefinitionRow) {
  const database = yield* Database
  return yield* database.query((db) =>
    db
      .select()
      .from(objectRecords)
      .where(
        and(
          eq(objectRecords.organizationId, definition.organizationId),
          eq(objectRecords.definitionId, definition.id),
          isNull(objectRecords.archivedAt),
        ),
      ),
  )
})

const requireEntry = Effect.fnUntraced(function* (organizationId: string, objectId: string, entryId: string) {
  const { definition } = yield* requireObject(organizationId, objectId)
  const row = (yield* loadLiveRows(definition)).find(({ id }) => id === entryId)
  return row ? { definition, row } : yield* apiError(404, 'not_found', 'The record was not found.')
})

const loadHandles = Effect.fnUntraced(function* (definition: ObjectDefinitionRow) {
  const database = yield* Database
  const rows = yield* database.query((db) =>
    db
      .select({ handle: objectRecords.handle })
      .from(objectRecords)
      .where(
        and(
          eq(objectRecords.organizationId, definition.organizationId),
          eq(objectRecords.definitionId, definition.id),
        ),
      ),
  )
  return new Set(rows.flatMap(({ handle }) => handle ?? []))
})

const checkEntry = Effect.fnUntraced(function* (definition: ObjectDefinitionRow, raw: unknown) {
  if (raw !== undefined && (!Predicate.isObject(raw) || Array.isArray(raw))) {
    return yield* apiError(422, 'validation_failed', 'Entry is invalid.', { values: ['must be an object'] })
  }
  const { values, errors } = checkValues(definition.fields, raw)
  if (Object.keys(errors).length === 0) return values
  return yield* apiError(422, 'answers_invalid', 'Some values are missing or not valid.', errors)
})

const checkHandle = Effect.fnUntraced(function* (raw: unknown, taken: ReadonlySet<string>) {
  if (isKey(raw) && !taken.has(raw)) return raw
  return yield* apiError(422, 'validation_failed', 'Entry is invalid.', {
    handle: [isKey(raw) ? 'is already taken' : 'can use up to 60 lowercase letters, digits, - and _'],
  })
})

export const loadEntries = Effect.fn('Objects.loadEntries')(function* (organizationId: string, objectId: string) {
  const { definition } = yield* requireObject(organizationId, objectId)
  return (yield* loadLiveRows(definition))
    .map((row) => serializeEntry(definition, row))
    .sort((a, b) => a.display_name.localeCompare(b.display_name) || a.id.localeCompare(b.id))
})

export const createEntry = Effect.fn('Objects.createEntry')(function* (
  organizationId: string,
  objectId: string,
  body: Record<string, unknown>,
  options: { recordedByUserId: string; nowIso: string },
) {
  const { definition, entries } = yield* requireObject(organizationId, objectId)
  if (entries >= MAX_ENTRIES) {
    return yield* apiError(422, 'validation_failed', `An object can have at most ${MAX_ENTRIES} entries.`)
  }
  const values = yield* checkEntry(definition, body.values)
  const taken = yield* loadHandles(definition)
  const handle =
    body.handle === undefined
      ? freeKey(nameOf(definition, values, 'entry'), 'entry', taken)
      : yield* checkHandle(body.handle, taken)
  const row: ObjectRecordRow = {
    id: crypto.randomUUID(),
    organizationId,
    definitionId: definition.id,
    handle,
    name: definition.name,
    body: null,
    fields: definition.fields,
    values,
    recordedByUserId: options.recordedByUserId,
    archivedAt: null,
    createdAt: options.nowIso,
    updatedAt: options.nowIso,
  }
  const database = yield* Database
  yield* database.query((db) => db.insert(objectRecords).values(row))
  return serializeEntry(definition, row)
}, transact)

export const updateEntry = Effect.fn('Objects.updateEntry')(function* (
  organizationId: string,
  objectId: string,
  entryId: string,
  body: Record<string, unknown>,
  nowIso: string,
) {
  const { definition, row } = yield* requireEntry(organizationId, objectId, entryId)
  const values = body.values === undefined ? row.values : yield* checkEntry(definition, body.values)
  const handle =
    body.handle === undefined || body.handle === row.handle
      ? row.handle
      : yield* checkHandle(body.handle, yield* loadHandles(definition))
  const change = { values, handle, name: definition.name, fields: definition.fields, updatedAt: nowIso }
  const database = yield* Database
  yield* database.query((db) => db.update(objectRecords).set(change).where(eq(objectRecords.id, row.id)))
  return serializeEntry(definition, { ...row, ...change })
}, transact)

export const archiveEntry = Effect.fn('Objects.archiveEntry')(function* (
  organizationId: string,
  objectId: string,
  entryId: string,
  nowIso: string,
) {
  const { definition, row } = yield* requireEntry(organizationId, objectId, entryId)
  const archived = { archivedAt: nowIso, updatedAt: nowIso }
  const database = yield* Database
  yield* database.query((db) => db.update(objectRecords).set(archived).where(eq(objectRecords.id, row.id)))
  return serializeEntry(definition, { ...row, ...archived })
}, transact)
