import type { Permission, Schemas } from '@flowfokus/api'
import { and, eq } from 'drizzle-orm'
import { Effect, Predicate } from 'effect'
import { apiError } from '../../../http/errors.ts'
import { Database, transact } from '../../db/client.ts'
import { members, type MetaobjectDefinitionRow, metaobjectDefinitions, type MetaobjectEntryRow, metaobjectEntries, programs, sales, type StoredField, type StoredValues } from '../../db/schema.ts'
import { readFields } from '../forms/fields.ts'
import { loadLiveApps } from '../live-apps.ts'
import { readEntryValues } from './insert.ts'
import { loadReferenceNames, serializeReferences } from './references.ts'
import { readableTargets } from './rows.ts'

type ScreenName = Schemas['ScreenName']

interface Screen {
  screen: ScreenName
  name: string
  table: typeof members | typeof programs | typeof sales
  read: Permission
  write: Permission
}

const SCREENS: readonly Screen[] = [
  { screen: 'member', name: 'Member', table: members, read: 'members:read', write: 'members:create' },
  { screen: 'program', name: 'Program', table: programs, read: 'programs:read', write: 'programs:manage' },
  { screen: 'sale', name: 'Sale', table: sales, read: 'purchases:read', write: 'purchases:create' },
]

export type StoredScreen = Omit<Schemas['ScreenFields'], 'sections'> & { order: string[] }

interface Target {
  organizationId: string
  permissions: readonly Permission[]
  screen: string
  id: string
}

const notFound = () => apiError(404, 'not_found', 'The record was not found.')

// WHY: A business cannot name an object like this, so its own types never take the type of a screen.
const typeOf = (screen: ScreenName) => `$${screen}`

const loadDefinitions = Effect.fnUntraced(function* (organizationId: string) {
  const database = yield* Database
  return yield* database.query((db) =>
    db
      .select()
      .from(metaobjectDefinitions)
      .where(and(eq(metaobjectDefinitions.organizationId, organizationId), eq(metaobjectDefinitions.kind, 'custom_fields'))),
  )
})

const loadDefinition = Effect.fnUntraced(function* (organizationId: string, screen: ScreenName) {
  return (yield* loadDefinitions(organizationId)).find(({ type }) => type === typeOf(screen)) ?? null
})

const requireScreen = Effect.fnUntraced(function* (screen: string) {
  return SCREENS.find((known) => known.screen === screen) ?? (yield* notFound())
})

const versionOf = (row: Pick<MetaobjectEntryRow, 'createdAt' | 'updatedAt'> | null) => (row ? (row.updatedAt ?? row.createdAt) : null)

const serializeScreen = (
  screen: ScreenName,
  definition: Pick<MetaobjectDefinitionRow, 'fields' | 'sectionOrder' | 'createdAt' | 'updatedAt'> | null,
): StoredScreen => ({
  screen,
  fields: definition?.fields ?? [],
  order: definition?.sectionOrder ?? [],
  updated_at: versionOf(definition),
})

const requireVersion = Effect.fnUntraced(function* (given: unknown, current: string | null) {
  if (given !== null && !Predicate.isString(given)) {
    return yield* apiError(422, 'validation_failed', 'The request is invalid.', { updated_at: ['is needed'] })
  }
  if (given !== current) {
    return yield* apiError(409, 'version_conflict', 'These fields changed at the same time. Load them again.')
  }
})

export const loadScreenFields = Effect.fn('Objects.loadScreenFields')(function* (organizationId: string) {
  const definitions = yield* loadDefinitions(organizationId)
  return SCREENS.map(({ screen }) => serializeScreen(screen, definitions.find(({ type }) => type === typeOf(screen)) ?? null))
})

const MAX_SECTIONS = 200

const isOrder = (value: unknown): value is string[] =>
  Array.isArray(value) && value.length <= MAX_SECTIONS && value.every((key) => Predicate.isString(key) && key.length <= 300)

const writeDefinition = Effect.fnUntraced(function* (
  organizationId: string,
  { screen, name }: Screen,
  current: MetaobjectDefinitionRow | null,
  change: Pick<MetaobjectDefinitionRow, 'fields' | 'sectionOrder' | 'updatedAt'>,
) {
  const database = yield* Database
  if (current) {
    const own = and(eq(metaobjectDefinitions.organizationId, organizationId), eq(metaobjectDefinitions.id, current.id))
    yield* database.query((db) => db.update(metaobjectDefinitions).set(change).where(own))
  } else {
    const row = { id: crypto.randomUUID(), organizationId, kind: 'custom_fields' as const, type: typeOf(screen), name, createdAt: change.updatedAt, ...change }
    yield* database.query((db) => db.insert(metaobjectDefinitions).values(row))
  }
})

export const saveScreenFields = Effect.fn('Objects.saveScreenFields')(function* (
  organizationId: string,
  name: string,
  body: Record<string, unknown>,
  nowIso: string,
) {
  const known = yield* requireScreen(name)
  const { screen } = known
  const current = yield* loadDefinition(organizationId, screen)
  yield* requireVersion(body.updated_at, versionOf(current))
  const empty = Array.isArray(body.fields) && body.fields.length === 0
  const fields = empty ? ({ ok: true, value: [] } as const) : readFields(body.fields, current?.fields ?? [], { references: true })
  if (!fields.ok) return yield* apiError(422, 'validation_failed', 'The fields are invalid.', { fields: [fields.error] })
  const old = current?.sectionOrder ?? []
  const order = body.section_order === undefined ? old : body.section_order
  if (!isOrder(order)) return yield* apiError(422, 'validation_failed', 'The order is invalid.', { section_order: ['is invalid'] })
  yield* requireAppFields(organizationId, screen, fields.value)
  const change = { fields: [...fields.value], sectionOrder: [...new Set([...order, ...old])].slice(0, MAX_SECTIONS), updatedAt: nowIso }
  yield* writeDefinition(organizationId, known, current, change)
  return serializeScreen(screen, { ...change, createdAt: nowIso })
}, transact)

export const replaceRecordFields = Effect.fn('Objects.replaceRecordFields')(function* (
  organizationId: string,
  screen: ScreenName,
  { drop, add }: { drop: ReadonlySet<string>; add: readonly StoredField[] },
  nowIso: string,
) {
  const current = yield* loadDefinition(organizationId, screen)
  const fields = [...(current?.fields ?? []).filter(({ id }) => !drop.has(id)), ...add]
  yield* writeDefinition(organizationId, yield* requireScreen(screen), current, { fields, sectionOrder: current?.sectionOrder ?? [], updatedAt: nowIso })
})

const requireAppFields = Effect.fnUntraced(function* (organizationId: string, screen: ScreenName, fields: readonly StoredField[]) {
  const shape = ({ id, label, kind, required, options, reference_target: target }: Omit<StoredField, 'highlight'>) =>
    JSON.stringify([id, label, kind, required, options, target])
  const given = new Set(fields.map(shape))
  for (const { manifest } of yield* loadLiveApps(organizationId)) {
    const changed = (manifest.record_fields?.[screen] ?? []).find((field) => !given.has(shape(field)))
    if (changed) {
      return yield* apiError(422, 'validation_failed', 'The fields are invalid.', {
        fields: [`${changed.label} belongs to the app ${manifest.name}. Change it there`],
      })
    }
  }
})

export const setRecordValues = Effect.fn('Objects.setRecordValues')(function* (
  target: Target,
  changes: Readonly<Record<string, StoredValues[string] | undefined>>,
  options: { nowIso: string; userId: string },
) {
  const definition = yield* requireRecord(target, 'write')
  if (!definition) return yield* notFound()
  const row = yield* loadRow(target, definition)
  const values = Object.fromEntries(
    Object.entries({ ...row?.values, ...changes }).flatMap(([id, value]) => (value === undefined ? [] : [[id, value]])),
  )
  yield* writeRow(target, definition, row, values, options)
})

export const requireRecord = Effect.fnUntraced(function* (
  { organizationId, permissions, screen, id }: Target,
  use: 'read' | 'write',
) {
  const { table, screen: name, ...needs } = yield* requireScreen(screen)
  if (!permissions.includes(needs[use])) {
    return yield* apiError(403, 'forbidden', `This action needs the ${needs[use]} permission.`)
  }
  const database = yield* Database
  const [found] = yield* database.query((db) =>
    db
      .select({ id: table.id })
      .from(table)
      .where(and(eq(table.organizationId, organizationId), eq(table.id, id)))
      .limit(1),
  )
  if (!found) return yield* notFound()
  return yield* loadDefinition(organizationId, name)
})

const loadRow = Effect.fnUntraced(function* ({ organizationId, id }: Target, definition: MetaobjectDefinitionRow) {
  const database = yield* Database
  const [row] = yield* database.query((db) =>
    db
      .select()
      .from(metaobjectEntries)
      .where(
        and(
          eq(metaobjectEntries.organizationId, organizationId),
          eq(metaobjectEntries.definitionId, definition.id),
          eq(metaobjectEntries.handle, id),
        ),
      )
      .limit(1),
  )
  return row ?? null
})

const writeRow = Effect.fnUntraced(function* (
  target: Target,
  definition: MetaobjectDefinitionRow,
  row: MetaobjectEntryRow | null,
  values: StoredValues,
  { nowIso, userId }: { nowIso: string; userId: string },
) {
  const change = { values, fields: definition.fields, updatedAt: nowIso }
  const database = yield* Database
  if (row) {
    const own = and(eq(metaobjectEntries.organizationId, target.organizationId), eq(metaobjectEntries.id, row.id))
    yield* database.query((db) => db.update(metaobjectEntries).set(change).where(own))
    return
  }
  const added = {
    id: crypto.randomUUID(),
    organizationId: target.organizationId,
    definitionId: definition.id,
    handle: target.id,
    name: definition.name,
    recordedByUserId: userId,
    createdAt: nowIso,
    ...change,
  }
  yield* database.query((db) => db.insert(metaobjectEntries).values(added))
})

const serialize = Effect.fnUntraced(function* (
  { organizationId, permissions }: Target,
  definition: MetaobjectDefinitionRow | null,
  row: Pick<MetaobjectEntryRow, 'values' | 'createdAt' | 'updatedAt'> | null,
) {
  const fields = definition?.fields ?? []
  const values = Object.fromEntries(fields.flatMap(({ id }) => (row?.values[id] === undefined ? [] : [[id, row.values[id]]])))
  const names = yield* loadReferenceNames(organizationId, fields, [{ values }])
  return {
    fields,
    values,
    references: serializeReferences(fields, values, names, readableTargets(permissions)),
    updated_at: versionOf(row),
  } satisfies Schemas['RecordFields']
})

export const loadRecordFields = Effect.fn('Objects.loadRecordFields')(function* (target: Target) {
  const definition = yield* requireRecord(target, 'read')
  return yield* serialize(target, definition, definition && (yield* loadRow(target, definition)))
})

export const saveRecordFields = Effect.fn('Objects.saveRecordFields')(function* (
  target: Target,
  body: Record<string, unknown>,
  { nowIso, userId }: { nowIso: string; userId: string },
) {
  const definition = yield* requireRecord(target, 'write')
  if (!definition || definition.fields.length === 0) return yield* notFound()
  const row = yield* loadRow(target, definition)
  yield* requireVersion(body.updated_at, versionOf(row))
  if (body.values === undefined) {
    return yield* apiError(422, 'validation_failed', 'The request is invalid.', { values: ['is needed'] })
  }
  const known = new Set(definition.fields.map(({ id }) => id))
  const removed = Object.fromEntries(Object.entries(row?.values ?? {}).filter(([id]) => !known.has(id)))
  const values = { ...removed, ...(yield* readEntryValues(definition, body.values)) }
  yield* writeRow(target, definition, row, values, { nowIso, userId })
  return yield* serialize(target, definition, { values, createdAt: nowIso, updatedAt: nowIso })
}, transact)
