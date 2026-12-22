import { eq } from 'drizzle-orm'
import { Effect } from 'effect'
import { Database } from '../../db/client.ts'
import { saleNumbering } from '../../db/schema.ts'

const DEFAULT_NUMBERING = { prefix: '#', suffix: '', nextNumber: 1001 }

export const loadSaleNumbering = Effect.fn('Sales.loadSaleNumbering')(function* (organizationId: string) {
  const database = yield* Database
  const [row] = yield* database.query((db) =>
    db
      .select({
        prefix: saleNumbering.prefix,
        suffix: saleNumbering.suffix,
        nextNumber: saleNumbering.nextNumber,
      })
      .from(saleNumbering)
      .where(eq(saleNumbering.organizationId, organizationId))
      .limit(1),
  )
  return row ?? DEFAULT_NUMBERING
})

export const saveSaleNumbering = Effect.fn('Sales.saveSaleNumbering')(function* (
  organizationId: string,
  numbering: { prefix: string; suffix: string; nextNumber: number },
  nowIso: string,
) {
  const database = yield* Database
  yield* database.query((db) =>
    db
      .insert(saleNumbering)
      .values({ organizationId, ...numbering, updatedAt: nowIso })
      .onConflictDoUpdate({ target: saleNumbering.organizationId, set: { ...numbering, updatedAt: nowIso } }),
  )
})

export const takeSaleNumber = Effect.fn('Sales.takeSaleNumber')(function* (organizationId: string, nowIso: string) {
  const numbering = yield* loadSaleNumbering(organizationId)
  const { prefix, suffix, nextNumber } = numbering
  yield* saveSaleNumbering(organizationId, { ...numbering, nextNumber: nextNumber + 1 }, nowIso)
  return { numberSequence: nextNumber, number: `${prefix}${nextNumber}${suffix}` }
})
