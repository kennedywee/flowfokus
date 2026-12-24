import type { Permission, Schemas } from '@flowfokus/api'
import { and, eq, isNull } from 'drizzle-orm'
import { Effect, Predicate } from 'effect'
import { apiError } from '../../../http/errors.ts'
import { Database } from '../../db/client.ts'
import { type MetaobjectDefinitionRow, type MetaobjectEntryRow, metaobjectEntries, type StoredValues } from '../../db/schema.ts'
import { requireObject } from './definitions.ts'
import { findBrokenRules, listAvailable } from './logic.ts'
import { loadReferenceNames, serializeReferences } from './references.ts'

export function nameOf({ fields }: Pick<MetaobjectDefinitionRow, 'fields'>, values: StoredValues, handle: string): string {
  const naming = fields.find(({ kind }) => kind === 'text')
  const value = naming && values[naming.id]
  return Predicate.isString(value) ? value : handle
}

export const isEntry = ({ organizationId, id }: Pick<MetaobjectEntryRow, 'organizationId' | 'id'>) =>
  and(eq(metaobjectEntries.organizationId, organizationId), eq(metaobjectEntries.id, id))

type Shape = Pick<MetaobjectDefinitionRow, 'organizationId' | 'fields' | 'actions'>
type Entry = Schemas['ObjectEntry']

export function readableTargets(permissions: readonly Permission[]): ReadonlySet<Schemas['ReferenceTarget']> {
  return new Set([
    ...(permissions.includes('members:read') ? (['member'] as const) : []),
    ...(permissions.includes('programs:read') ? (['program'] as const) : []),
    ...(permissions.includes('products:read') ? (['price'] as const) : []),
    ...(permissions.includes('purchases:read') ? (['sale'] as const) : []),
  ])
}

export const serializeEntries = Effect.fn('Objects.serializeEntries')(function* (
  definition: Shape,
  rows: readonly MetaobjectEntryRow[],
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
  row: MetaobjectEntryRow,
  permissions: readonly Permission[],
) {
  const [entry] = yield* serializeEntries(definition, [row], permissions)
  return entry ?? (yield* apiError(404, 'not_found', 'The record was not found.'))
})

function serializeEntry(definition: Shape, row: MetaobjectEntryRow): Omit<Entry, 'references'> {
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

export const loadLiveRows = Effect.fn('Objects.loadLiveRows')(function* (definition: MetaobjectDefinitionRow) {
  const database = yield* Database
  return yield* database.query((db) =>
    db
      .select()
      .from(metaobjectEntries)
      .where(
        and(
          eq(metaobjectEntries.organizationId, definition.organizationId),
          eq(metaobjectEntries.definitionId, definition.id),
          isNull(metaobjectEntries.archivedAt),
        ),
      ),
  )
})

export const requireEntry = Effect.fnUntraced(function* (organizationId: string, objectId: string, entryId: string) {
  const { definition } = yield* requireObject(organizationId, objectId)
  const row = (yield* loadLiveRows(definition)).find(({ id }) => id === entryId)
  return row ? { definition, row } : yield* apiError(404, 'not_found', 'The record was not found.')
})

export const requireRules = Effect.fnUntraced(function* (
  definition: MetaobjectDefinitionRow,
  values: StoredValues,
  entryId: string | null,
) {
  if (definition.rules.length === 0) return
  const others = (yield* loadLiveRows(definition)).filter(({ id }) => id !== entryId)
  const broken = findBrokenRules(definition, values, others)
  if (Object.keys(broken).length > 0) return yield* invalidValues(broken)
})

export const invalidValues = (problems: Record<string, string[]>) =>
  apiError(422, 'answers_invalid', 'Some values are missing or not valid.', problems)
