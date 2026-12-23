import type { Permission, Schemas } from '@flowfokus/api'
import { and, eq, isNull } from 'drizzle-orm'
import { Effect, Predicate } from 'effect'
import { apiError } from '../../../http/errors.ts'
import { Database, transact } from '../../db/client.ts'
import { type ObjectDefinitionRow, type ObjectRecordRow, objectRecords, type StoredValues } from '../../db/schema.ts'
import { checkValues } from '../forms/values.ts'
import { requireObject } from './definitions.ts'
import { freeKey, isKey } from './keys.ts'
import { findBrokenRules, listAvailable } from './logic.ts'
import { findMissingReferences, loadReferenceNames, serializeReferences } from './references.ts'

const MAX_ENTRIES = 500

function nameOf({ fields }: Pick<ObjectDefinitionRow, 'fields'>, values: StoredValues, handle: string): string {
  const naming = fields.find(({ kind }) => kind === 'text')
  const value = naming && values[naming.id]
  return Predicate.isString(value) ? value : handle
}

export const isEntry = ({ organizationId, id }: Pick<ObjectRecordRow, 'organizationId' | 'id'>) =>
  and(eq(objectRecords.organizationId, organizationId), eq(objectRecords.id, id))

type Shape = Pick<ObjectDefinitionRow, 'organizationId' | 'fields' | 'actions'>
type Entry = Schemas['ObjectEntry']

function readableTargets(permissions: readonly Permission[]): ReadonlySet<Schemas['ReferenceTarget']> {
  return new Set([
    ...(permissions.includes('members:read') ? (['member'] as const) : []),
    ...(permissions.includes('programs:read') ? (['program'] as const) : []),
  ])
}

export const serializeEntries = Effect.fn('Objects.serializeEntries')(function* (
  definition: Shape,
  rows: readonly ObjectRecordRow[],
  permissions: readonly Permission[],
) {
  const names = yield* loadReferenceNames(definition.organizationId, definition.fields, rows)
  const readable = readableTargets(permissions)
  return rows
    .map((row): Entry => {
      const entry = serializeEntry(definition, row)
      return { ...entry, references: serializeReferences(definition.fields, entry.values, names, readable) }
    })
    .sort((a, b) => a.display_name.localeCompare(b.display_name) || a.id.localeCompare(b.id))
})

export const serializeOne = Effect.fnUntraced(function* (
  definition: Shape,
  row: ObjectRecordRow,
  permissions: readonly Permission[],
) {
  const [entry] = yield* serializeEntries(definition, [row], permissions)
  return entry ?? (yield* apiError(404, 'not_found', 'The record was not found.'))
})

function serializeEntry(definition: Shape, row: ObjectRecordRow): Omit<Entry, 'references'> {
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
    available_actions: row.archivedAt ? [] : listAvailable(definition.actions, values),
    created_at: row.createdAt,
    updated_at: row.updatedAt ?? row.createdAt,
    archived_at: row.archivedAt,
  }
}

export const loadLiveRows = Effect.fn('Objects.loadLiveRows')(function* (definition: ObjectDefinitionRow) {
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

export const requireEntry = Effect.fnUntraced(function* (organizationId: string, objectId: string, entryId: string) {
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

export const requireRules = Effect.fnUntraced(function* (
  definition: ObjectDefinitionRow,
  values: StoredValues,
  entryId: string | null,
) {
  if (definition.rules.length === 0) return
  const others = (yield* loadLiveRows(definition)).filter(({ id }) => id !== entryId)
  const broken = findBrokenRules(definition, values, others)
  if (Object.keys(broken).length > 0) return yield* invalidValues(broken)
})

const invalidValues = (problems: Record<string, string[]>) =>
  apiError(422, 'answers_invalid', 'Some values are missing or not valid.', problems)

export const readEntryValues = Effect.fnUntraced(function* (
  definition: Pick<ObjectDefinitionRow, 'organizationId' | 'fields'>,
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

const checkHandle = Effect.fnUntraced(function* (raw: unknown, taken: ReadonlySet<string>) {
  if (isKey(raw) && !taken.has(raw)) return raw
  return yield* apiError(422, 'validation_failed', 'Entry is invalid.', {
    handle: [isKey(raw) ? 'is already taken' : 'can use up to 60 lowercase letters, digits, - and _'],
  })
})

export const loadEntries = Effect.fn('Objects.loadEntries')(function* (
  organizationId: string,
  objectId: string,
  permissions: readonly Permission[],
) {
  const { definition } = yield* requireObject(organizationId, objectId)
  return yield* serializeEntries(definition, yield* loadLiveRows(definition), permissions)
})

export const createEntry = Effect.fn('Objects.createEntry')(function* (
  organizationId: string,
  objectId: string,
  body: Record<string, unknown>,
  options: { recordedByUserId: string; permissions: readonly Permission[]; nowIso: string },
) {
  const { definition, entries } = yield* requireObject(organizationId, objectId)
  if (entries >= MAX_ENTRIES) {
    return yield* apiError(422, 'validation_failed', `An object can have at most ${MAX_ENTRIES} entries.`)
  }
  const values = yield* readEntryValues(definition, body.values)
  yield* requireRules(definition, values, null)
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
  return yield* serializeOne(definition, row, options.permissions)
}, transact)

export const updateEntry = Effect.fn('Objects.updateEntry')(function* (
  organizationId: string,
  objectId: string,
  entryId: string,
  body: Record<string, unknown>,
  { permissions, nowIso }: { permissions: readonly Permission[]; nowIso: string },
) {
  const { definition, row } = yield* requireEntry(organizationId, objectId, entryId)
  const known = new Set(definition.fields.map(({ id }) => id))
  const removed = Object.fromEntries(Object.entries(row.values).filter(([id]) => !known.has(id)))
  const values =
    body.values === undefined ? row.values : { ...removed, ...(yield* readEntryValues(definition, body.values)) }
  if (body.values !== undefined) yield* requireRules(definition, values, row.id)
  const handle =
    body.handle === undefined || body.handle === row.handle
      ? row.handle
      : yield* checkHandle(body.handle, yield* loadHandles(definition))
  const change = { values, handle, name: definition.name, fields: definition.fields, updatedAt: nowIso }
  const database = yield* Database
  yield* database.query((db) => db.update(objectRecords).set(change).where(isEntry(row)))
  return yield* serializeOne(definition, { ...row, ...change }, permissions)
}, transact)

export const archiveEntry = Effect.fn('Objects.archiveEntry')(function* (
  organizationId: string,
  objectId: string,
  entryId: string,
  { permissions, nowIso }: { permissions: readonly Permission[]; nowIso: string },
) {
  const { definition, row } = yield* requireEntry(organizationId, objectId, entryId)
  const archived = { archivedAt: nowIso, updatedAt: nowIso }
  const database = yield* Database
  yield* database.query((db) => db.update(objectRecords).set(archived).where(isEntry(row)))
  return yield* serializeOne(definition, { ...row, ...archived }, permissions)
}, transact)
