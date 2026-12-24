import type { Permission } from '@flowfokus/api'
import { and, eq, gt } from 'drizzle-orm'
import { DateTime, Effect } from 'effect'
import { apiError } from '../../../http/errors.ts'
import { Database, transact } from '../../db/client.ts'
import { type MetaobjectDefinitionRow, metaobjectEntries, type StoredAction } from '../../db/schema.ts'
import { byMember, byStaff, recordEntryEvent } from '../events/index.ts'
import { runSavedAutomations } from './automations.ts'
import { requireObject } from './definitions.ts'
import { checkHandle, insertEntry, loadHandles, MAX_ENTRIES, readEntryValues } from './insert.ts'
import { isEntry, loadLiveRows, requireEntry, requireRules, serializeEntries, serializeOne } from './rows.ts'
import { applySets, listChanged, type Moment, pickFields } from './step.ts'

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
  options: Moment & { userId: string; permissions: readonly Permission[] },
) {
  const object = yield* requireObject(organizationId, objectId)
  const { definition } = object
  const { userId, nowIso } = options
  const row = yield* insertEntry(object, body, { actor: byStaff(userId), recordedByUserId: userId, nowIso })
  const last = yield* runSavedAutomations(definition, row, 'added', options)
  return yield* serializeOne(definition, last, options.permissions)
}, transact)

const MAX_REQUESTS_A_DAY = 5

// WHY: An action or an automation can empty the member field, so the limit counts who sent the entry, not whom it points at.
const countRequests = Effect.fnUntraced(function* ({ organizationId, id }: MetaobjectDefinitionRow, userId: string, since: string) {
  const database = yield* Database
  const sent = and(
    eq(metaobjectEntries.organizationId, organizationId),
    eq(metaobjectEntries.definitionId, id),
    eq(metaobjectEntries.recordedByUserId, userId),
    gt(metaobjectEntries.createdAt, since),
  )
  return (yield* database.query((db) => db.select({ id: metaobjectEntries.id }).from(metaobjectEntries).where(sent))).length
})

interface Requester {
  userId: string
  memberId: string
  memberField: string
}

export const addMemberEntry = Effect.fn('Objects.addMemberEntry')(function* (
  { organizationId, id }: Pick<MetaobjectDefinitionRow, 'organizationId' | 'id'>,
  requester: Requester,
  { asks, sets, body }: Pick<StoredAction, 'asks' | 'sets'> & { body: Record<string, unknown> },
  moment: Moment,
) {
  const object = yield* requireObject(organizationId, id)
  const { definition, entries } = object
  if (entries >= MAX_ENTRIES) return yield* apiError(409, 'action_unavailable', 'This page takes no more requests now.')
  const dayAgo = DateTime.formatIso(DateTime.subtract(DateTime.makeUnsafe(moment.nowIso), { hours: 24 }))
  if ((yield* countRequests(definition, requester.userId, dayAgo)) >= MAX_REQUESTS_A_DAY) {
    return yield* apiError(429, 'rate_limited', `You can send ${MAX_REQUESTS_A_DAY} requests a day here. Try again tomorrow.`)
  }
  const answers = yield* readEntryValues({ organizationId, fields: pickFields(definition.fields, asks) }, body.values)
  const values = applySets({ ...answers, [requester.memberField]: requester.memberId }, definition.fields, { sets }, moment.today)
  const save = { actor: byMember(requester.memberId), recordedByUserId: requester.userId, nowIso: moment.nowIso }
  const row = yield* insertEntry(object, { values }, save)
  yield* runSavedAutomations(definition, row, 'added', moment)
})

export const updateEntry = Effect.fn('Objects.updateEntry')(function* (
  organizationId: string,
  objectId: string,
  entryId: string,
  body: Record<string, unknown>,
  { permissions, userId, ...moment }: Moment & { userId: string; permissions: readonly Permission[] },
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
  yield* database.query((db) => db.update(metaobjectEntries).set(change).where(isEntry(row)))
  const saved = { ...row, ...change }
  const changedFields = listChanged(row.values, values)
  if (changedFields.length === 0) return yield* serializeOne(definition, saved, permissions)
  const save = { actor: byStaff(userId), nowIso: moment.nowIso }
  yield* recordEntryEvent(definition, row.id, { type: 'entry.updated', changedFields }, save)
  const last = yield* runSavedAutomations(definition, saved, 'changed', moment)
  return yield* serializeOne(definition, last, permissions)
}, transact)

export const archiveEntry = Effect.fn('Objects.archiveEntry')(function* (
  organizationId: string,
  objectId: string,
  entryId: string,
  { permissions, userId, nowIso }: { permissions: readonly Permission[]; userId: string; nowIso: string },
) {
  const { definition, row } = yield* requireEntry(organizationId, objectId, entryId)
  const archived = { archivedAt: nowIso, updatedAt: nowIso }
  const database = yield* Database
  yield* database.query((db) => db.update(metaobjectEntries).set(archived).where(isEntry(row)))
  yield* recordEntryEvent(definition, row.id, { type: 'entry.archived' }, { actor: byStaff(userId), nowIso })
  return yield* serializeOne(definition, { ...row, ...archived }, permissions)
}, transact)
