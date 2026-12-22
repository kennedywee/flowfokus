import { and, eq } from 'drizzle-orm'
import { Effect } from 'effect'
import { Database } from '../../db/client.ts'
import { saleNumbering, sales } from '../../db/schema.ts'
import { apiError } from '../../../http/errors.ts'

const MAX_SALE_NUMBER = 999_999_999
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
  const database = yield* Database
  const numberFor = (sequence: number) => `${numbering.prefix}${sequence}${numbering.suffix}`
  const isTaken = (sequence: number) =>
    database.query((db) =>
      db
        .select({ id: sales.id })
        .from(sales)
        .where(and(eq(sales.organizationId, organizationId), eq(sales.number, numberFor(sequence))))
        .limit(1),
    )

  let sequence = numbering.nextNumber
  while (sequence <= MAX_SALE_NUMBER && (yield* isTaken(sequence)).length > 0) sequence += 1
  if (sequence > MAX_SALE_NUMBER) {
    return yield* apiError(422, 'validation_failed', 'Sale numbers have run out.', {
      next_sale_number: [`must be between 1 and ${MAX_SALE_NUMBER}`],
    })
  }
  yield* saveSaleNumbering(organizationId, { ...numbering, nextNumber: sequence + 1 }, nowIso)
  return { numberSequence: sequence, number: numberFor(sequence) }
})
