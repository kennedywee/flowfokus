import { and, eq, isNull } from 'drizzle-orm'
import { Effect } from 'effect'
import { Database, transact } from '../../db/client.ts'
import { bookings, checkouts } from '../../db/schema.ts'
import { releaseOpenTimes } from '../availability/index.ts'

export const releaseCheckoutHold = Effect.fn('Checkouts.releaseCheckoutHold')(function* (
  organizationId: string,
  checkoutId: string,
  nowIso: string,
) {
  const database = yield* Database
  const [checkout] = yield* database.query((db) =>
    db
      .select({ status: checkouts.status, expiresAt: checkouts.expiresAt })
      .from(checkouts)
      .where(and(eq(checkouts.organizationId, organizationId), eq(checkouts.id, checkoutId)))
      .limit(1),
  )
  if (checkout?.status !== 'open' || checkout.expiresAt > nowIso) return
  yield* database.query((db) =>
    db
      .update(bookings)
      .set({ cancelledAt: nowIso, cancelReason: 'The checkout expired before payment.', updatedAt: nowIso })
      .where(
        and(
          eq(bookings.organizationId, organizationId),
          eq(bookings.checkoutId, checkoutId),
          isNull(bookings.confirmedAt),
          isNull(bookings.cancelledAt),
        ),
      ),
  )
  yield* releaseOpenTimes(organizationId, nowIso)
}, transact)
