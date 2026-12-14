import { and, eq, gt, isNull } from 'drizzle-orm'
import { Effect } from 'effect'
import { Database } from '../../db/client.ts'
import {
  benefitGrants,
  bookings,
  entitlements,
  fulfillments,
  membershipPeriods,
  occurrences,
  saleLineItems,
  sales,
} from '../../db/schema.ts'
import { apiError } from '../../http/errors.ts'
import { cancelBookingRecord } from '../bookings/index.ts'
import { requireSaleById } from '../queries.ts'

export const voidSaleRecord = Effect.fn('Sales.voidSaleRecord')(function* (
  organizationId: string,
  saleId: string,
  actorUserId: string,
  reason: string,
  nowIso: string,
) {
  const database = yield* Database
  const sale = yield* requireSaleById(organizationId, saleId)
  if (sale.voidedAt !== null) return

  const trimmed = reason.trim()
  if (!trimmed) {
    return yield* apiError(422, 'validation_failed', 'Sale is invalid.', { void_reason: ["can't be blank"] })
  }

  const delivered = yield* database.query((db) =>
    db
      .select({ id: fulfillments.id })
      .from(fulfillments)
      .innerJoin(
        saleLineItems,
        and(eq(saleLineItems.id, fulfillments.saleLineItemId), eq(saleLineItems.organizationId, organizationId)),
      )
      .where(and(eq(fulfillments.organizationId, organizationId), eq(saleLineItems.saleId, sale.id)))
      .limit(1),
  )
  if (delivered[0]) {
    return yield* apiError(422, 'sale_not_voidable', 'A fulfilled sale cannot be void. Revoke its access instead.')
  }

  const kept = sale.paidMinor - sale.refundedMinor
  if (kept > 0) {
    return yield* apiError(422, 'sale_not_voidable', `Refund the ${kept} kept on this sale before you void it.`)
  }

  yield* database.query((db) =>
    db
      .update(sales)
      .set({
        voidedAt: nowIso,
        voidedByUserId: actorUserId,
        voidReason: trimmed,
        updatedAt: nowIso,
      })
      .where(eq(sales.id, sale.id)),
  )
})

export const revokeSaleFulfillments = Effect.fn('Sales.revokeSaleFulfillments')(function* (
  organizationId: string,
  saleId: string,
  actorUserId: string,
  reason: string,
  nowIso: string,
) {
  const database = yield* Database
  yield* requireSaleById(organizationId, saleId)

  const trimmed = reason.trim()
  if (!trimmed) {
    return yield* apiError(422, 'validation_failed', 'Fulfillment is invalid.', { revoke_reason: ["can't be blank"] })
  }

  const saleFulfillments = yield* database.query((db) =>
    db
      .select({ fulfillment: fulfillments })
      .from(fulfillments)
      .innerJoin(
        saleLineItems,
        and(eq(saleLineItems.id, fulfillments.saleLineItemId), eq(saleLineItems.organizationId, organizationId)),
      )
      .where(and(eq(fulfillments.organizationId, organizationId), eq(saleLineItems.saleId, saleId))),
  )

  if (saleFulfillments.length === 0) {
    return yield* apiError(
      422,
      'sale_not_delivered',
      'This sale has not been fulfilled, so there is no access to revoke.',
    )
  }

  for (const { fulfillment } of saleFulfillments) {
    if (fulfillment.revokedAt !== null) continue
    yield* database.query((db) =>
      db
        .update(fulfillments)
        .set({
          revokedAt: nowIso,
          revokedByUserId: actorUserId,
          revokeReason: trimmed,
          updatedAt: nowIso,
        })
        .where(eq(fulfillments.id, fulfillment.id)),
    )

    yield* database.query((db) =>
      db
        .update(membershipPeriods)
        .set({ revokedAt: nowIso, updatedAt: nowIso })
        .where(
          and(eq(membershipPeriods.organizationId, organizationId), eq(membershipPeriods.fulfillmentId, fulfillment.id)),
        ),
    )

    const grantRows = yield* database.query((db) =>
      db
        .select()
        .from(benefitGrants)
        .where(and(eq(benefitGrants.organizationId, organizationId), eq(benefitGrants.fulfillmentId, fulfillment.id))),
    )

    for (const grant of grantRows) {
      const entRows = yield* database.query((db) =>
        db
          .select()
          .from(entitlements)
          .where(and(eq(entitlements.organizationId, organizationId), eq(entitlements.benefitGrantId, grant.id))),
      )

      yield* database.query((db) =>
        db
          .update(entitlements)
          .set({ revokedAt: nowIso, updatedAt: nowIso })
          .where(and(eq(entitlements.organizationId, organizationId), eq(entitlements.benefitGrantId, grant.id))),
      )

      for (const ent of entRows) {
        const futureBookings = yield* database.query((db) =>
          db
            .select({ booking: bookings })
            .from(bookings)
            .innerJoin(
              occurrences,
              and(eq(occurrences.id, bookings.occurrenceId), eq(occurrences.organizationId, organizationId)),
            )
            .where(
              and(
                eq(bookings.organizationId, organizationId),
                eq(bookings.entitlementId, ent.id),
                isNull(bookings.cancelledAt),
                gt(occurrences.startsAt, nowIso),
              ),
            ),
        )
        for (const { booking } of futureBookings) {
          yield* cancelBookingRecord(organizationId, booking, {
            actorUserId,
            reason: `Access revoked: ${trimmed}`,
            nowIso,
            returnUse: false,
            force: true,
          })
        }
      }
    }
  }
})
