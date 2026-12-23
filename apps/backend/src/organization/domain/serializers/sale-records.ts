import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm'
import type { SQLiteColumn } from 'drizzle-orm/sqlite-core'
import { Effect } from 'effect'
import { type AppDb, Database } from '../../db/client.ts'
import {
  bookings,
  fulfillments,
  members,
  membershipPeriods,
  occurrences,
  payments,
  programs,
  refunds,
  saleLineItems,
  sales,
} from '../../db/schema.ts'

export interface SaleSelection {
  saleId?: string
  memberId?: string
  limit?: number
  offset?: number
  onlyOpen?: boolean
}

export const loadSaleRecords = Effect.fn('Serializers.loadSaleRecords')(function* (
  organizationId: string,
  options: SaleSelection,
) {
  const database = yield* Database
  const conditions = [eq(sales.organizationId, organizationId)]
  if (options.saleId) conditions.push(eq(sales.id, options.saleId))
  if (options.memberId) conditions.push(eq(sales.memberId, options.memberId))
  if (options.onlyOpen) conditions.push(isNull(sales.voidedAt))

  const selectedSaleIds = (db: AppDb) =>
    db
      .select({ id: sales.id })
      .from(sales)
      .where(and(...conditions))
      .orderBy(desc(sales.createdAt), desc(sales.id))
      .limit(options.limit ?? 100)
      .offset(options.offset ?? 0)
  const saleRows = yield* database.query((db) =>
    db
      .select()
      .from(sales)
      .where(inArray(sales.id, selectedSaleIds(db)))
      .orderBy(desc(sales.createdAt), desc(sales.id)),
  )

  if (saleRows.length === 0) return null

  const ofSales = <T extends { saleId: SQLiteColumn }>(table: T) => (db: AppDb) =>
    inArray(table.saleId, selectedSaleIds(db))
  const selectedFulfillmentIds = (db: AppDb) =>
    db
      .select({ id: fulfillments.id })
      .from(fulfillments)
      .innerJoin(saleLineItems, eq(saleLineItems.id, fulfillments.saleLineItemId))
      .where(and(eq(fulfillments.organizationId, organizationId), ofSales(saleLineItems)(db)))
  const selectedOccurrenceIds = (db: AppDb) =>
    db.select({ id: sales.occurrenceId }).from(sales).where(inArray(sales.id, selectedSaleIds(db)))
  const selectedMemberIds = (db: AppDb) =>
    sql`(
      SELECT ${sales.memberId} FROM ${sales} WHERE ${inArray(sales.id, selectedSaleIds(db))}
      UNION
      SELECT json_extract(attendee.value, '$.member_id')
      FROM ${sales}, json_each(${sales.attendees}) AS attendee
      WHERE ${inArray(sales.id, selectedSaleIds(db))}
    )`

  const [
    orgMembers,
    orgLines,
    orgPayments,
    orgRefunds,
    orgFulfillments,
    orgPeriods,
    orgOccurrences,
    orgPrograms,
    orgBookings,
  ] = yield* Effect.all(
    [
      database.query((db) =>
        db
          .select()
          .from(members)
          .where(and(eq(members.organizationId, organizationId), inArray(members.id, selectedMemberIds(db)))),
      ),
      database.query((db) =>
        db
          .select()
          .from(saleLineItems)
          .where(and(eq(saleLineItems.organizationId, organizationId), ofSales(saleLineItems)(db)))
          .orderBy(asc(saleLineItems.createdAt), asc(saleLineItems.id)),
      ),
      database.query((db) =>
        db
          .select()
          .from(payments)
          .where(and(eq(payments.organizationId, organizationId), ofSales(payments)(db)))
          .orderBy(asc(payments.receivedAt), asc(payments.createdAt)),
      ),
      database.query((db) =>
        db
          .select()
          .from(refunds)
          .where(and(eq(refunds.organizationId, organizationId), ofSales(refunds)(db)))
          .orderBy(asc(refunds.refundedAt), asc(refunds.createdAt)),
      ),
      database.query((db) =>
        db.select().from(fulfillments).where(inArray(fulfillments.id, selectedFulfillmentIds(db))),
      ),
      database.query((db) =>
        db
          .select()
          .from(membershipPeriods)
          .where(
            and(
              eq(membershipPeriods.organizationId, organizationId),
              inArray(membershipPeriods.fulfillmentId, selectedFulfillmentIds(db)),
            ),
          ),
      ),
      database.query((db) =>
        db
          .select()
          .from(occurrences)
          .where(
            and(eq(occurrences.organizationId, organizationId), inArray(occurrences.id, selectedOccurrenceIds(db))),
          ),
      ),
      database.query((db) =>
        db
          .select()
          .from(programs)
          .where(
            and(
              eq(programs.organizationId, organizationId),
              inArray(
                programs.id,
                db
                  .select({ id: occurrences.programId })
                  .from(occurrences)
                  .where(inArray(occurrences.id, selectedOccurrenceIds(db))),
              ),
            ),
          ),
      ),
      database.query((db) =>
        db
          .select()
          .from(bookings)
          .where(and(eq(bookings.organizationId, organizationId), ofSales(bookings)(db)))
          .orderBy(asc(bookings.createdAt), asc(bookings.id)),
      ),
    ],
  )
  return {
    saleRows,
    orgMembers,
    orgLines,
    orgPayments,
    orgRefunds,
    orgFulfillments,
    orgPeriods,
    orgOccurrences,
    orgPrograms,
    orgBookings,
  }
})
