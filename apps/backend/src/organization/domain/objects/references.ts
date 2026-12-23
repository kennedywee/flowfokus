import type { Schemas } from '@flowfokus/api'
import { and, eq, inArray } from 'drizzle-orm'
import { Effect, Predicate } from 'effect'
import { Database } from '../../db/client.ts'
import { members, programs, sales, type StoredField, type StoredValues } from '../../db/schema.ts'
import { loadPriceNames } from './prices.ts'

const MAX_IDS_PER_QUERY = 90

type Target = Schemas['ReferenceTarget']
type References = Schemas['ObjectEntry']['references']
type Names = Record<Target, ReadonlyMap<string, string>>

const NAMED = {
  member: { table: members, name: members.name },
  program: { table: programs, name: programs.name },
  sale: { table: sales, name: sales.number },
}

const loadNamed = Effect.fnUntraced(function* (organizationId: string, target: keyof typeof NAMED, ids: readonly string[]) {
  const { table, name } = NAMED[target]
  const database = yield* Database
  return yield* database.query((db) =>
    db
      .select({ id: table.id, name })
      .from(table)
      .where(and(eq(table.organizationId, organizationId), inArray(table.id, [...ids]))),
  )
})

const loadNames = Effect.fnUntraced(function* (organizationId: string, target: Target, ids: readonly string[]) {
  const names = new Map<string, string>()
  for (let start = 0; start < ids.length; start += MAX_IDS_PER_QUERY) {
    const some = ids.slice(start, start + MAX_IDS_PER_QUERY)
    const rows = target === 'price' ? yield* loadPriceNames(organizationId, some) : yield* loadNamed(organizationId, target, some)
    for (const { id, name } of rows) names.set(id, name)
  }
  return names
})

export const loadReferenceNames = Effect.fn('Objects.loadReferenceNames')(function* (
  organizationId: string,
  fields: readonly StoredField[],
  rows: readonly { values: StoredValues }[],
) {
  const idsOf = (target: Target) => {
    const pointing = fields.filter(({ reference_target }) => reference_target === target)
    const ids = rows.flatMap(({ values }) => pointing.map(({ id }) => values[id]))
    return [...new Set(ids.filter(Predicate.isString))]
  }
  return {
    member: yield* loadNames(organizationId, 'member', idsOf('member')),
    program: yield* loadNames(organizationId, 'program', idsOf('program')),
    price: yield* loadNames(organizationId, 'price', idsOf('price')),
    sale: yield* loadNames(organizationId, 'sale', idsOf('sale')),
  } satisfies Names
})

export function serializeReferences(
  fields: readonly StoredField[],
  values: StoredValues,
  names: Names,
  readable: ReadonlySet<Target>,
): References {
  return Object.fromEntries(
    fields.flatMap(({ id: fieldId, reference_target: target }) => {
      const id = values[fieldId]
      const name = target && readable.has(target) && Predicate.isString(id) ? names[target].get(id) : undefined
      return target && Predicate.isString(id) && name !== undefined ? [[fieldId, { target, id, name }]] : []
    }),
  )
}

export function findMissingReferences(
  fields: readonly StoredField[],
  values: StoredValues,
  names: Names,
): Record<string, string[]> {
  return Object.fromEntries(
    fields.flatMap(({ id: fieldId, reference_target: target }) => {
      const id = values[fieldId]
      return target && Predicate.isString(id) && !names[target].has(id) ? [[fieldId, ['was not found']]] : []
    }),
  )
}
