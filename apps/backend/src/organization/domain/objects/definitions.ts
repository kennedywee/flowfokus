import type { Schemas } from '@flowfokus/api'
import { and, asc, count, eq, isNull, sql } from 'drizzle-orm'
import { Effect, Predicate } from 'effect'
import { apiError } from '../../../http/errors.ts'
import { Database, transact } from '../../db/client.ts'
import { type MetaobjectDefinitionRow, metaobjectDefinitions, metaobjectEntries } from '../../db/schema.ts'
import { readFields } from '../forms/fields.ts'
import { freeKey, isKey } from './keys.ts'
import { loadTypes } from './types.ts'

const MAX_NAME = 100
export const MAX_OBJECTS = 50

const liveObjects = (organizationId: string) =>
  and(
    eq(metaobjectDefinitions.organizationId, organizationId),
    eq(metaobjectDefinitions.kind, 'custom'),
    isNull(metaobjectDefinitions.archivedAt),
  )

export const loadObjects = Effect.fn('Objects.loadObjects')(function* (organizationId: string) {
  const database = yield* Database
  return yield* database.query((db) =>
    db
      .select({ definition: metaobjectDefinitions, entries: count(metaobjectEntries.id) })
      .from(metaobjectDefinitions)
      .leftJoin(
        metaobjectEntries,
        and(
          eq(metaobjectEntries.organizationId, organizationId),
          eq(metaobjectEntries.definitionId, metaobjectDefinitions.id),
          isNull(metaobjectEntries.archivedAt),
        ),
      )
      .where(liveObjects(organizationId))
      .groupBy(metaobjectDefinitions.id)
      .orderBy(asc(sql`lower(${metaobjectDefinitions.name})`), asc(metaobjectDefinitions.id)),
  )
})

const requireStandalone = Effect.fnUntraced(function* (organizationId: string, id: string) {
  const found = yield* requireObject(organizationId, id)
  return found.definition.appId === null ? found : yield* apiError(404, 'not_found', 'The record was not found.')
})

export const requireObject = Effect.fn('Objects.requireObject')(function* (organizationId: string, id: string) {
  const found = (yield* loadObjects(organizationId)).find(({ definition }) => definition.id === id)
  return found ?? (yield* apiError(404, 'not_found', 'The record was not found.'))
})

export function serializeObject(row: MetaobjectDefinitionRow, entries: number): Schemas['ObjectDefinition'] {
  return {
    id: row.id,
    type: row.type,
    name: row.name,
    fields: row.fields,
    entry_count: entries,
    archived_at: row.archivedAt,
  }
}

const readObjectInput = Effect.fnUntraced(function* (
  body: Record<string, unknown>,
  current: MetaobjectDefinitionRow | null,
) {
  const errors: Record<string, string[]> = {}
  const name = Predicate.isString(body.name) ? body.name.trim() : body.name === undefined ? (current?.name ?? '') : ''
  if (!name) errors.name = ["can't be blank"]
  if (name.length > MAX_NAME) errors.name = [`is too long (maximum is ${MAX_NAME} characters)`]

  const fields =
    body.fields === undefined && current
      ? ({ ok: true, value: current.fields } as const)
      : readFields(body.fields, current?.fields ?? [], { references: true })
  if (!fields.ok) errors.fields = [fields.error]
  else if (!fields.value.some(({ kind }) => kind === 'text')) errors.fields = ['needs a short text field to name each entry']

  if (Object.keys(errors).length > 0 || !fields.ok) {
    return yield* apiError(422, 'validation_failed', 'Object is invalid.', errors)
  }
  return { name, fields: fields.value }
})

export const createObject = Effect.fn('Objects.createObject')(function* (
  organizationId: string,
  body: Record<string, unknown>,
  nowIso: string,
) {
  const input = yield* readObjectInput(body, null)
  const taken = yield* loadTypes(organizationId)
  const type = body.type === undefined ? freeKey(input.name, 'object', taken) : body.type
  if (!isKey(type) || taken.has(type)) {
    return yield* apiError(422, 'validation_failed', 'Object is invalid.', {
      type: [isKey(type) ? 'is already taken' : 'can use up to 60 lowercase letters, digits, - and _'],
    })
  }
  if ((yield* loadObjects(organizationId)).length >= MAX_OBJECTS) {
    return yield* apiError(422, 'validation_failed', `A business can have at most ${MAX_OBJECTS} objects.`)
  }
  const row: MetaobjectDefinitionRow = {
    id: crypto.randomUUID(),
    organizationId,
    appId: null,
    kind: 'custom',
    type,
    ...input,
    body: null,
    asked: 'never',
    onNewMember: false,
    programIds: [],
    rules: [],
    actions: [],
    automations: [],
    sectionOrder: [],
    archivedAt: null,
    createdAt: nowIso,
    updatedAt: nowIso,
  }
  const database = yield* Database
  yield* database.query((db) => db.insert(metaobjectDefinitions).values(row))
  return serializeObject(row, 0)
}, transact)

export const updateObject = Effect.fn('Objects.updateObject')(function* (
  organizationId: string,
  id: string,
  body: Record<string, unknown>,
  nowIso: string,
) {
  const { definition, entries } = yield* requireStandalone(organizationId, id)
  if (body.type !== undefined && body.type !== definition.type) {
    return yield* apiError(422, 'validation_failed', 'Object is invalid.', { type: ['cannot change'] })
  }
  const input = { ...(yield* readObjectInput(body, definition)), updatedAt: nowIso }
  const database = yield* Database
  yield* database.query((db) => db.update(metaobjectDefinitions).set(input).where(eq(metaobjectDefinitions.id, definition.id)))
  return serializeObject({ ...definition, ...input }, entries)
}, transact)

export const archiveObject = Effect.fn('Objects.archiveObject')(function* (
  organizationId: string,
  id: string,
  nowIso: string,
) {
  const { definition, entries } = yield* requireStandalone(organizationId, id)
  const archived = { archivedAt: nowIso, updatedAt: nowIso }
  const database = yield* Database
  yield* database.query((db) =>
    db.update(metaobjectDefinitions).set(archived).where(eq(metaobjectDefinitions.id, definition.id)),
  )
  return serializeObject({ ...definition, ...archived }, entries)
}, transact)
