import type { Permission } from '@flowfokus/api'
import { and, eq } from 'drizzle-orm'
import { Effect, Predicate } from 'effect'
import { apiError } from '../../../http/errors.ts'
import { Database, transact } from '../../db/client.ts'
import { type ObjectDefinitionRow, type ObjectRecordRow, objectRecords } from '../../db/schema.ts'
import { checkValues } from '../forms/values.ts'
import { runSavedAutomations } from './automations.ts'
import { requireObject } from './definitions.ts'
import { freeKey, isKey } from './keys.ts'
import { findMissingReferences, loadReferenceNames } from './references.ts'
import {
  invalidValues,
  isEntry,
  loadLiveRows,
  nameOf,
  requireEntry,
  requireRules,
  serializeEntries,
  serializeOne,
} from './rows.ts'
import { type Moment, sameValues } from './step.ts'

const MAX_ENTRIES = 500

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
  options: Moment & { recordedByUserId: string; permissions: readonly Permission[] },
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
  const last = yield* runSavedAutomations(definition, row, 'added', options)
  return yield* serializeOne(definition, last, options.permissions)
}, transact)

export const updateEntry = Effect.fn('Objects.updateEntry')(function* (
  organizationId: string,
  objectId: string,
  entryId: string,
  body: Record<string, unknown>,
  { permissions, ...moment }: Moment & { permissions: readonly Permission[] },
) {
  const { definition, row } = yield* requireEntry(organizationId, objectId, entryId)
  if (body.updated_at !== undefined && body.updated_at !== (row.updatedAt ?? row.createdAt)) {
    return yield* apiError(409, 'version_conflict', 'This entry changed at the same time. Load it again.')
  }
  const known = new Set(definition.fields.map(({ id }) => id))
  const removed = Object.fromEntries(Object.entries(row.values).filter(([id]) => !known.has(id)))
  const values =
    body.values === undefined ? row.values : { ...removed, ...(yield* readEntryValues(definition, body.values)) }
  if (body.values !== undefined) yield* requireRules(definition, values, row.id)
  const handle =
    body.handle === undefined || body.handle === row.handle
      ? row.handle
      : yield* checkHandle(body.handle, yield* loadHandles(definition))
  const change = { values, handle, name: definition.name, fields: definition.fields, updatedAt: moment.nowIso }
  const database = yield* Database
  yield* database.query((db) => db.update(objectRecords).set(change).where(isEntry(row)))
  const saved = { ...row, ...change }
  const last = sameValues(values, row.values) ? saved : yield* runSavedAutomations(definition, saved, 'changed', moment)
  return yield* serializeOne(definition, last, permissions)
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
