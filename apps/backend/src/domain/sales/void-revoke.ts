import { and, eq, gt, inArray, isNull } from 'drizzle-orm'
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
import { buildCancelStatements } from '../bookings/index.ts'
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

  const fulfillmentIds = saleFulfillments.map(({ fulfillment }) => fulfillment.id)
  const liveEntitlements = yield* database.query((db) =>
    db
      .select({ id: entitlements.id })
      .from(entitlements)
      .innerJoin(
        benefitGrants,
        and(eq(benefitGrants.id, entitlements.benefitGrantId), eq(benefitGrants.organizationId, organizationId)),
      )
      .where(
        and(
          eq(entitlements.organizationId, organizationId),
          inArray(benefitGrants.fulfillmentId, fulfillmentIds),
          isNull(entitlements.revokedAt),
        ),
      ),
  )
  const entitlementIds = liveEntitlements.map((row) => row.id)
  const futureBookings =
    entitlementIds.length > 0
      ? yield* database.query((db) =>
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
                inArray(bookings.entitlementId, entitlementIds),
                isNull(bookings.cancelledAt),
                gt(occurrences.startsAt, nowIso),
              ),
            ),
        )
      : []
  const cancelReason = `Access revoked: ${trimmed}`

  yield* database.batch((db) => [
    db
      .update(fulfillments)
      .set({ revokedAt: nowIso, revokedByUserId: actorUserId, revokeReason: trimmed, updatedAt: nowIso })
      .where(and(inArray(fulfillments.id, fulfillmentIds), isNull(fulfillments.revokedAt))),
    db
      .update(membershipPeriods)
      .set({ revokedAt: nowIso, updatedAt: nowIso })
      .where(
        and(
          eq(membershipPeriods.organizationId, organizationId),
          inArray(membershipPeriods.fulfillmentId, fulfillmentIds),
          isNull(membershipPeriods.revokedAt),
        ),
      ),
    ...(entitlementIds.length > 0
      ? [
          db
            .update(entitlements)
            .set({ revokedAt: nowIso, updatedAt: nowIso })
            .where(inArray(entitlements.id, entitlementIds)),
        ]
      : []),
    ...futureBookings.flatMap(({ booking }) =>
      buildCancelStatements(db, booking, undefined, { actorUserId, reason: cancelReason, nowIso }),
    ),
  ])
})
