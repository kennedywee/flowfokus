import { and, eq, gt, inArray, isNotNull, isNull } from 'drizzle-orm'
import { Effect } from 'effect'
import { type AppDb, Database, transact } from '../../db/client.ts'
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
import type { OrganizationRow } from '../../../directory/schema.ts'
import { apiError } from '../../../http/errors.ts'
import { releaseOpenTimes } from '../availability/index.ts'
import { byStaff, recordEvents } from '../events/index.ts'
import { reportEvent } from '../objects/events.ts'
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
  const payload = { member_id: sale.memberId, total_minor: sale.totalMinor, currency: sale.currency }
  yield* recordEvents(organizationId, [{ type: 'sale.voided', subjectId: sale.id, payload }], { actor: byStaff(actorUserId), nowIso })
  yield* releaseOpenTimes(organizationId, nowIso)
}, transact)

export const revokeSaleFulfillments = Effect.fn('Sales.revokeSaleFulfillments')(function* (
  organization: Pick<OrganizationRow, 'id' | 'timezone'>,
  saleId: string,
  actorUserId: string,
  reason: string,
  nowIso: string,
) {
  const { id: organizationId } = organization
  const database = yield* Database
  yield* requireSaleById(organizationId, saleId)

  const trimmed = reason.trim()
  if (!trimmed) {
    return yield* apiError(422, 'validation_failed', 'Fulfillment is invalid.', { revoke_reason: ["can't be blank"] })
  }

  const saleFulfillmentIds = (db: AppDb) =>
    db
      .select({ id: fulfillments.id })
      .from(fulfillments)
      .innerJoin(
        saleLineItems,
        and(eq(saleLineItems.id, fulfillments.saleLineItemId), eq(saleLineItems.organizationId, organizationId)),
      )
      .where(and(eq(fulfillments.organizationId, organizationId), eq(saleLineItems.saleId, saleId)))
  const delivered = yield* database.query((db) => saleFulfillmentIds(db).limit(1))
  if (delivered.length === 0) {
    return yield* apiError(
      422,
      'sale_not_delivered',
      'This sale has not been fulfilled, so there is no access to revoke.',
    )
  }

  const cancelReason = `Access revoked: ${trimmed}`
  const saleEntitlementIds = (db: AppDb) =>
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
          inArray(benefitGrants.fulfillmentId, saleFulfillmentIds(db)),
          isNull(entitlements.revokedAt),
        ),
      )
  const futureBookings = (db: AppDb) =>
    and(
      eq(bookings.organizationId, organizationId),
      inArray(bookings.entitlementId, saleEntitlementIds(db)),
      inArray(
        bookings.occurrenceId,
        db
          .select({ id: occurrences.id })
          .from(occurrences)
          .where(and(eq(occurrences.organizationId, organizationId), gt(occurrences.startsAt, nowIso))),
      ),
      isNull(bookings.cancelledAt),
    )
  const confirmed = yield* database.query((db) =>
    db.select({ id: bookings.id }).from(bookings).where(and(futureBookings(db), isNotNull(bookings.confirmedAt))),
  )
  yield* database.batch((db) => {
    return [
      db
        .update(bookings)
        .set({ cancelledAt: nowIso, cancelReason, cancelledByUserId: actorUserId, updatedAt: nowIso })
        .where(futureBookings(db)),
      db
        .update(entitlements)
        .set({ revokedAt: nowIso, updatedAt: nowIso })
        .where(inArray(entitlements.id, saleEntitlementIds(db))),
      db
        .update(membershipPeriods)
        .set({ revokedAt: nowIso, updatedAt: nowIso })
        .where(
          and(
            eq(membershipPeriods.organizationId, organizationId),
            inArray(membershipPeriods.fulfillmentId, saleFulfillmentIds(db)),
            isNull(membershipPeriods.revokedAt),
          ),
        ),
      db
        .update(fulfillments)
        .set({ revokedAt: nowIso, revokedByUserId: actorUserId, revokeReason: trimmed, updatedAt: nowIso })
        .where(and(inArray(fulfillments.id, saleFulfillmentIds(db)), isNull(fulfillments.revokedAt))),
    ]
  })
  yield* releaseOpenTimes(organizationId, nowIso)
  const cancelled = { kind: 'booking.cancelled', bookingIds: confirmed.map(({ id }) => id) } as const
  yield* reportEvent(organization, cancelled, { actor: byStaff(actorUserId), nowIso })
}, transact)
