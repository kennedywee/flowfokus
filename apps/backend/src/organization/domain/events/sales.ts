import { and, eq } from 'drizzle-orm'
import { Effect } from 'effect'
import { Database } from '../../db/client.ts'
import { saleLineItems, sales } from '../../db/schema.ts'
import { recordEvents, type Save } from './record.ts'

export const recordSaleEvent = Effect.fn('Events.recordSaleEvent')(function* (
  organizationId: string,
  type: 'sale.created' | 'sale.paid',
  saleId: string,
  save: Save,
) {
  const database = yield* Database
  const lines = yield* database.query((db) =>
    db
      .select({
        memberId: sales.memberId,
        totalMinor: sales.totalMinor,
        currency: sales.currency,
        productId: saleLineItems.productId,
      })
      .from(sales)
      .innerJoin(saleLineItems, and(eq(saleLineItems.organizationId, organizationId), eq(saleLineItems.saleId, sales.id)))
      .where(and(eq(sales.organizationId, organizationId), eq(sales.id, saleId))),
  )
  const recorded = lines.slice(0, 1).map(({ memberId, totalMinor, currency }) => ({
    type,
    subjectId: saleId,
    payload: {
      member_id: memberId,
      total_minor: totalMinor,
      currency,
      product_ids: [...new Set(lines.map(({ productId }) => productId))],
    },
  }))
  yield* recordEvents(organizationId, recorded, save)
})
