import type { Permission } from '@flowfokus/api'
import { Effect } from 'effect'
import { apiError } from '../../../http/errors.ts'
import { Database, transact } from '../../db/client.ts'
import { objectRecords } from '../../db/schema.ts'
import { runSavedAutomations } from './automations.ts'
import { requireObject } from './definitions.ts'
import { checkHandle, insertEntry, loadHandles, readEntryValues } from './insert.ts'
import { isEntry, loadLiveRows, requireEntry, requireRules, serializeEntries, serializeOne } from './rows.ts'
import { type Moment, sameValues } from './step.ts'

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
  const object = yield* requireObject(organizationId, objectId)
  const { definition } = object
  const row = yield* insertEntry(object, body, options)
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
