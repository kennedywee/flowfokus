import type { Schemas } from '@flowfokus/api'
import { and, asc, eq } from 'drizzle-orm'
import { Effect } from 'effect'
import { Database } from '../../db/client.ts'
import { bookings, checkouts, members, occurrences, programs } from '../../db/schema.ts'
import { apiError } from '../../http/errors.ts'
import { loadPriceWithProductAndVariant } from '../queries.ts'

export const loadCheckout = Effect.fn('Serializers.loadCheckout')(function* (
  organizationId: string,
  checkoutId: string,
  nowIso: string,
  testPaymentsEnabled: boolean,
) {
  const database = yield* Database
  const rows = yield* database.query((db) =>
    db
      .select()
      .from(checkouts)
      .where(and(eq(checkouts.organizationId, organizationId), eq(checkouts.id, checkoutId)))
      .limit(1),
  )
  const checkout = rows[0]
  if (!checkout) return yield* apiError(404, 'not_found', 'The record was not found.')

  const checkoutOccurrenceId = checkout.occurrenceId
  const [priceInfo, occRows, checkoutBookings, orgMembers] = yield* Effect.all(
    [
      loadPriceWithProductAndVariant(organizationId, checkout.priceId),
      checkoutOccurrenceId
        ? database.query((db) =>
            db
              .select({ occurrence: occurrences, program: programs })
              .from(occurrences)
              .innerJoin(
                programs,
                and(eq(programs.id, occurrences.programId), eq(programs.organizationId, organizationId)),
              )
              .where(and(eq(occurrences.organizationId, organizationId), eq(occurrences.id, checkoutOccurrenceId)))
              .limit(1),
          )
        : Effect.succeed([]),
      database.query((db) =>
        db
          .select()
          .from(bookings)
          .where(and(eq(bookings.organizationId, organizationId), eq(bookings.checkoutId, checkout.id)))
          .orderBy(asc(bookings.createdAt), asc(bookings.id)),
      ),
      database.query((db) => db.select().from(members).where(eq(members.organizationId, organizationId))),
    ],
    { concurrency: 'unbounded' },
  )

  if (!priceInfo) return yield* apiError(404, 'not_found', 'The record was not found.')
  const memberMap = new Map(orgMembers.map((m) => [m.id, m]))
  const occInfo = occRows[0]
  const expired = checkout.status === 'open' && checkout.expiresAt <= nowIso
  const effectiveStatus: Schemas['CheckoutStatus'] = expired ? 'expired' : checkout.status

  const attendees: Schemas['CheckoutAttendee'][] = checkout.attendees.map((entry) => {
    if (entry.member_id) {
      const m = memberMap.get(entry.member_id)
      return { name: m?.name ?? '', guest: false }
    }
    return { name: entry.guest_name ?? '', guest: true }
  })

  const result: Schemas['Checkout'] = {
    id: checkout.id,
    status: effectiveStatus,
    provider: checkout.provider,
    payment_url:
      checkout.status === 'open' && testPaymentsEnabled && checkout.provider === 'test'
        ? `/checkouts/${checkout.id}/test-payment`
        : null,
    amount_minor: checkout.amountMinor,
    currency: checkout.currency,
    expires_at: checkout.expiresAt,
    completed_at: checkout.completedAt,
    product_name: priceInfo.product.name,
    product_kind: priceInfo.product.kind,
    variant_name: priceInfo.variant.name,
    price_label: priceInfo.price.label,
    occurrence: occInfo
      ? {
          id: occInfo.occurrence.id,
          program_name: occInfo.program.name,
          starts_at: occInfo.occurrence.startsAt,
          ends_at: occInfo.occurrence.endsAt,
        }
      : null,
    quantity: checkout.quantity,
    attendees,
    sale_id: checkout.saleId,
    booking_id: checkoutBookings[0]?.id ?? null,
  }
  return result
})
