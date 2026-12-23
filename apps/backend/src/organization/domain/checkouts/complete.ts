import { and, eq, isNull } from 'drizzle-orm'
import { Effect } from 'effect'
import { Database, transact } from '../../db/client.ts'
import {
  bookings,
  type CheckoutRow,
  checkouts,
  occurrences,
  payments,
  saleLineItems,
  sales,
} from '../../db/schema.ts'
import type { OrganizationRow } from '../../../directory/schema.ts'
import { apiError } from '../../../http/errors.ts'
import { requestFingerprint } from '../../../http/idempotency.ts'
import { removeJob } from '../../jobs/queue.ts'
import { byMember, recordEvents, recordSaleEvent, type Save } from '../events/index.ts'
import { runEventAutomations } from '../objects/events.ts'
import { loadPriceWithProductAndVariant } from '../queries.ts'
import { fulfillSaleItems, snapshotPriceLine, takeSaleNumber } from '../sales/index.ts'

export const completeCheckoutRecord = Effect.fn('Checkouts.completeCheckoutRecord')(function* (
  organization: Pick<OrganizationRow, 'id' | 'timezone'>,
  checkout: CheckoutRow,
  nowIso: string,
) {
  const { id: organizationId } = organization
  const database = yield* Database
  if (checkout.status === 'paid') {
    if (checkout.saleId) yield* fulfillSaleItems(organization, checkout.saleId, fulfillOptions(nowIso))
    return
  }
  if (checkout.status === 'cancelled') {
    return yield* apiError(422, 'checkout_closed', 'This checkout was cancelled.')
  }
  if (checkout.expiresAt <= nowIso) {
    return yield* apiError(422, 'checkout_closed', 'This checkout expired. Start again.')
  }

  if (checkout.occurrenceId) {
    const occurrenceId = checkout.occurrenceId
    const occurrenceRows = yield* database.query((db) =>
      db
        .select()
        .from(occurrences)
        .where(and(eq(occurrences.organizationId, organizationId), eq(occurrences.id, occurrenceId)))
        .limit(1),
    )
    const occurrence = occurrenceRows[0]
    if (!occurrence || occurrence.cancelledAt !== null || occurrence.endsAt <= nowIso) {
      return yield* apiError(422, 'occurrence_unavailable', 'This time is no longer available. Start again.')
    }
    const heldRows = yield* database.query((db) =>
      db
        .select()
        .from(bookings)
        .where(
          and(
            eq(bookings.organizationId, organizationId),
            eq(bookings.checkoutId, checkout.id),
            isNull(bookings.confirmedAt),
            isNull(bookings.cancelledAt),
          ),
        ),
    )
    if (heldRows.length !== checkout.quantity) {
      return yield* apiError(
        422,
        'occurrence_unavailable',
        'The spots for this time are no longer held. Start again.',
      )
    }
  }

  const priceMatch = yield* loadPriceWithProductAndVariant(organizationId, checkout.priceId)
  if (!priceMatch) return yield* apiError(404, 'not_found', 'The record was not found.')

  const snapshot = yield* snapshotPriceLine(
    organizationId,
    priceMatch.price,
    priceMatch.product,
    priceMatch.variant,
    checkout.quantity,
  )
  const saleId = crypto.randomUUID()
  const paymentId = crypto.randomUUID()
  const saleNumber = yield* takeSaleNumber(organizationId, nowIso)
  const saleFp = requestFingerprint({ checkout_id: checkout.id })
  const payFp =
    checkout.amountMinor > 0
      ? requestFingerprint({ provider: checkout.provider, reference: checkout.providerReference })
      : null

  yield* database.batch((db) => [
    db.insert(sales).values({
      id: saleId,
      organizationId,
      memberId: checkout.memberId,
      locationId: null,
      createdByUserId: null,
      currency: checkout.currency,
      totalMinor: checkout.amountMinor,
      paidMinor: checkout.amountMinor,
      refundedMinor: 0,
      purchasedAt: nowIso,
      idempotencyKey: `checkout-${checkout.id}`,
      requestFingerprint: saleFp,
      channel: 'online',
      occurrenceId: checkout.occurrenceId,
      attendees: checkout.attendees,
      ...saleNumber,
      createdAt: nowIso,
      updatedAt: nowIso,
    }),
    db.insert(saleLineItems).values({
      id: crypto.randomUUID(),
      organizationId,
      saleId,
      priceId: snapshot.priceId,
      productId: snapshot.productId,
      variantId: snapshot.variantId,
      productName: snapshot.productName,
      variantName: snapshot.variantName,
      priceLabel: snapshot.priceLabel,
      quantity: snapshot.quantity,
      unitAmountMinor: snapshot.unitAmountMinor,
      totalMinor: snapshot.totalMinor,
      currency: snapshot.currency,
      terms: snapshot.terms,
      createdAt: nowIso,
      updatedAt: nowIso,
    }),
    ...(checkout.amountMinor > 0 && payFp
      ? [
          db.insert(payments).values({
            id: paymentId,
            organizationId,
            saleId,
            recordedByUserId: null,
            amountMinor: checkout.amountMinor,
            currency: checkout.currency,
            paymentMethod: 'online',
            provider: checkout.provider,
            reference: checkout.providerReference,
            receivedAt: nowIso,
            idempotencyKey: `${checkout.provider}-${checkout.providerReference}`,
            requestFingerprint: payFp,
            createdAt: nowIso,
            updatedAt: nowIso,
          }),
        ]
      : []),
    db
      .update(checkouts)
      .set({ status: 'paid', saleId, completedAt: nowIso, updatedAt: nowIso })
      .where(eq(checkouts.id, checkout.id)),
  ])

  const save: Save = { actor: byMember(checkout.memberId), nowIso }
  yield* recordSaleEvent(organizationId, 'sale.created', saleId, save)
  if (checkout.amountMinor > 0) {
    const payload = {
      sale_id: saleId,
      member_id: checkout.memberId,
      amount_minor: checkout.amountMinor,
      currency: checkout.currency,
      payment_method: 'online',
    } as const
    yield* recordEvents(organizationId, [{ type: 'payment.created', subjectId: paymentId, payload }], save)
  }
  yield* recordSaleEvent(organizationId, 'sale.paid', saleId, save)
  yield* removeJob('release_checkout_hold', checkout.id)
  yield* fulfillSaleItems(organization, saleId, fulfillOptions(nowIso))
  // WHY: These automations can match entries that the automations of the bookings added, so they run after delivery.
  yield* runEventAutomations(organization, { kind: 'sale.paid', saleId }, nowIso)
}, transact)

function fulfillOptions(nowIso: string) {
  return { actorUserId: null, earlyReason: null, lineItemIds: null, nowIso }
}
