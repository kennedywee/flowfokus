import { and, asc, eq, isNull } from 'drizzle-orm'
import { Effect } from 'effect'
import { loadStaffNames } from '../../../directory/staff.ts'
import { Database, transact } from '../../db/client.ts'
import {
  bookings,
  members,
  type OccurrenceRow,
  prices,
  products,
  productVariants,
  programHosts,
} from '../../db/schema.ts'
import { apiError } from '../../../http/errors.ts'
import { loadReservedSpots } from '../availability/reserved.ts'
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

export const countTakenSpots = Effect.fn('Bookings.countTakenSpots')(function* (
  organizationId: string,
  occurrenceId: string,
  nowIso: string,
) {
  const reserved = yield* loadReservedSpots(organizationId)
  return (yield* countFillingBookings(organizationId, occurrenceId, nowIso)) + (reserved.get(occurrenceId) ?? 0)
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
}, transact)

export const loadProgramHostsMap = Effect.fn('Bookings.loadProgramHostsMap')(function* (organizationId: string) {
  const database = yield* Database
  const rows = yield* database.query((db) =>
    db
      .select({ programId: programHosts.programId, membershipId: programHosts.organizationMembershipId })
      .from(programHosts)
      .where(eq(programHosts.organizationId, organizationId))
      .orderBy(asc(programHosts.position), asc(programHosts.createdAt)),
  )
  const hosts = new Map<string, { id: string; name: string }[]>()
  if (rows.length === 0) return hosts

  const names = yield* loadStaffNames(organizationId)
  for (const { programId, membershipId } of rows) {
    const name = names.get(membershipId)
    if (name) hosts.set(programId, [...(hosts.get(programId) ?? []), { id: membershipId, name }])
  }
  return hosts
})

export const loadSessionHosts = Effect.fn('Bookings.loadSessionHosts')(function* (organizationId: string) {
  const programs = yield* loadProgramHostsMap(organizationId)
  const names = yield* loadStaffNames(organizationId)
  return ({ hostId, programId }: Pick<OccurrenceRow, 'hostId' | 'programId'>) => {
    if (!hostId) return programs.get(programId) ?? []
    const name = names.get(hostId)
    return name ? [{ id: hostId, name }] : []
  }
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
