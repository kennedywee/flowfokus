import { and, eq } from 'drizzle-orm'
import { Effect } from 'effect'
import { Database } from '../../db/client.ts'
import { checkouts } from '../../db/schema.ts'
import { apiError } from '../../../http/errors.ts'

export const requireMemberCheckout = Effect.fn('Checkouts.requireMemberCheckout')(function* (
  organizationId: string,
  memberId: string,
  checkoutId: string,
) {
  const database = yield* Database
  const rows = yield* database.query((db) =>
    db
      .select()
      .from(checkouts)
      .where(
        and(
          eq(checkouts.organizationId, organizationId),
          eq(checkouts.memberId, memberId),
          eq(checkouts.id, checkoutId),
        ),
      )
      .limit(1),
  )
  const checkout = rows[0]
  if (!checkout) return yield* apiError(404, 'not_found', 'The record was not found.')
  return checkout
})
