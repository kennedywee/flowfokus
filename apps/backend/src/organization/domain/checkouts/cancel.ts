import { and, eq } from 'drizzle-orm'
import { Effect } from 'effect'
import { Database, transact } from '../../db/client.ts'
import { bookings, checkouts } from '../../db/schema.ts'
import type { OrganizationRow } from '../../../directory/schema.ts'
import { apiError } from '../../../http/errors.ts'
import { removeJob } from '../../jobs/queue.ts'
import { cancelBookingRecord } from '../bookings/index.ts'
import { loadCheckout } from '../serializers/index.ts'
import { requireMemberCheckout } from './lookup.ts'

export const cancelMemberCheckout = Effect.fn('Checkouts.cancelMemberCheckout')(function* (
  organization: Pick<OrganizationRow, 'id' | 'timezone'>,
  memberId: string,
  checkoutId: string,
  nowIso: string,
) {
  const { id: organizationId } = organization
  const database = yield* Database
  const checkout = yield* requireMemberCheckout(organizationId, memberId, checkoutId)
  if (checkout.status === 'paid') {
    return yield* apiError(422, 'checkout_closed', 'This checkout is already paid.')
  }

  if (checkout.status !== 'cancelled') {
    yield* database.query((db) =>
      db.update(checkouts).set({ status: 'cancelled', updatedAt: nowIso }).where(eq(checkouts.id, checkout.id)),
    )
    const heldRows = yield* database.query((db) =>
      db
        .select()
        .from(bookings)
        .where(and(eq(bookings.organizationId, organizationId), eq(bookings.checkoutId, checkout.id))),
    )
    yield* removeJob('release_checkout_hold', checkout.id)
    for (const b of heldRows) {
      yield* cancelBookingRecord(organization, b, {
        actorUserId: null,
        reason: 'The checkout was cancelled.',
        nowIso,
        returnUse: false,
        force: true,
      })
    }
  }

  return yield* loadCheckout(organizationId, checkout.id, nowIso)
}, transact)
