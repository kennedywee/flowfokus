import { and, eq, isNotNull, isNull, notExists } from 'drizzle-orm'
import { Effect } from 'effect'
import { type AppDb, Database } from '../../db/client.ts'
import { fulfillments, occurrences, saleLineItems, sales } from '../../db/schema.ts'

export const undeliveredSale = (db: AppDb) =>
  and(
    isNull(sales.voidedAt),
    notExists(
      db
        .select({ id: fulfillments.id })
        .from(fulfillments)
        .innerJoin(saleLineItems, eq(saleLineItems.id, fulfillments.saleLineItemId))
        .where(eq(saleLineItems.saleId, sales.id)),
    ),
  )

export const loadReservedSpots = Effect.fn('Availability.loadReservedSpots')(function* (organizationId: string) {
  const database = yield* Database
  const rows = yield* database.query((db) =>
    db
      .select({ occurrenceId: occurrences.id, attendees: sales.attendees })
      .from(sales)
      .innerJoin(occurrences, eq(occurrences.id, sales.occurrenceId))
      .where(and(eq(sales.organizationId, organizationId), isNotNull(occurrences.hostId), undeliveredSale(db))),
  )
  const reserved = new Map<string, number>()
  for (const { occurrenceId, attendees } of rows) {
    reserved.set(occurrenceId, (reserved.get(occurrenceId) ?? 0) + Math.max(attendees.length, 1))
  }
  return reserved
})
