import { and, asc, eq, isNull } from 'drizzle-orm'
import { Effect } from 'effect'
import { Database } from '../../db/client.ts'
import {
  bookings,
  members,
  organizationMemberships,
  prices,
  products,
  productVariants,
  programHosts,
  users,
} from '../../db/schema.ts'
import { formatActorName } from '../../http/auth.ts'
import { apiError } from '../../http/errors.ts'
import { fillingBookingCondition } from '../queries.ts'
import { serializePrice } from '../serializers/index.ts'

export const countFillingBookings = Effect.fn('Bookings.countFillingBookings')(function* (
  organizationId: string,
  occurrenceId: string,
  nowIso: string,
) {
  const database = yield* Database
  const rows = yield* database.query((db) =>
    db
      .select({ id: bookings.id })
      .from(bookings)
      .where(and(fillingBookingCondition(organizationId, nowIso), eq(bookings.occurrenceId, occurrenceId))),
  )
  return rows.length
})

export const releaseExpiredHoldForMember = Effect.fn('Bookings.releaseExpiredHoldForMember')(function* (
  organizationId: string,
  occurrenceId: string,
  memberId: string,
  nowIso: string,
) {
  const database = yield* Database
  const rows = yield* database.query((db) =>
    db
      .select()
      .from(bookings)
      .where(
        and(
          eq(bookings.organizationId, organizationId),
          eq(bookings.occurrenceId, occurrenceId),
          eq(bookings.memberId, memberId),
          isNull(bookings.cancelledAt),
        ),
      )
      .limit(1),
  )
  const live = rows[0]
  if (!live) return null
  if (live.confirmedAt === null && live.heldUntil !== null && live.heldUntil <= nowIso) {
    yield* database.query((db) =>
      db
        .update(bookings)
        .set({
          cancelledAt: nowIso,
          cancelReason: 'The checkout expired before payment.',
          updatedAt: nowIso,
        })
        .where(eq(bookings.id, live.id)),
    )
    return null
  }
  return live
})

export const loadProgramHostsMap = Effect.fn('Bookings.loadProgramHostsMap')(function* (organizationId: string) {
  const database = yield* Database
  const rows = yield* database.query((db) =>
    db
      .select({
        programId: programHosts.programId,
        membershipId: organizationMemberships.id,
        firstName: users.firstName,
        lastName: users.lastName,
        email: users.email,
      })
      .from(programHosts)
      .innerJoin(
        organizationMemberships,
        and(
          eq(organizationMemberships.id, programHosts.organizationMembershipId),
          eq(organizationMemberships.organizationId, organizationId),
        ),
      )
      .innerJoin(users, eq(users.id, organizationMemberships.userId))
      .where(eq(programHosts.organizationId, organizationId))
      .orderBy(asc(programHosts.position), asc(programHosts.createdAt)),
  )

  const map = new Map<string, { id: string; name: string }[]>()
  for (const row of rows) {
    const list = map.get(row.programId) ?? []
    list.push({ id: row.membershipId, name: formatActorName(row) })
    map.set(row.programId, list)
  }
  return map
})

export const loadTicketPricesForProgram = Effect.fn('Bookings.loadTicketPricesForProgram')(function* (
  organizationId: string,
  programId: string,
) {
  const database = yield* Database
  const rows = yield* database.query((db) =>
    db
      .select({ price: prices })
      .from(prices)
      .innerJoin(
        products,
        and(
          eq(products.id, prices.productId),
          eq(products.organizationId, organizationId),
          eq(products.kind, 'ticket'),
          eq(products.programId, programId),
        ),
      )
      .innerJoin(
        productVariants,
        and(
          eq(productVariants.id, prices.variantId),
          eq(productVariants.organizationId, organizationId),
          isNull(productVariants.archivedAt),
        ),
      )
      .where(
        and(eq(prices.organizationId, organizationId), eq(prices.available, true), isNull(prices.archivedAt)),
      )
      .orderBy(asc(prices.amountMinor), asc(prices.createdAt)),
  )

  return rows.map(({ price }) => serializePrice(price))
})

export const loadMemberById = Effect.fn('Bookings.loadMemberById')(function* (
  organizationId: string,
  memberId: string,
) {
  const database = yield* Database
  const rows = yield* database.query((db) =>
    db
      .select()
      .from(members)
      .where(and(eq(members.organizationId, organizationId), eq(members.id, memberId)))
      .limit(1),
  )
  const member = rows[0]
  if (!member) return yield* apiError(404, 'not_found', 'The record was not found.')
  return member
})
