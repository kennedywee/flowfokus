import { and, eq, gt, inArray, isNotNull, isNull, or } from 'drizzle-orm'
import { Effect } from 'effect'
import { Database } from '../../db/client.ts'
import { bookings, checkouts, occurrences, prices, products, productVariants, programs, sales } from '../../db/schema.ts'
import { loadRenewedLine } from '../sales/renewal.ts'
import type { Asked } from './questions.ts'

type Session = Extract<Asked, { on: 'booking' }>['session']

// WHY: Asking again for a request that succeeded already must return its result, whatever the code would say now.
const hasBooking = Effect.fnUntraced(function* (organizationId: string, memberId: string, session: Session, nowIso: string) {
  const database = yield* Database
  const rows = yield* database.query((db) =>
    db
      .select({ id: bookings.id })
      .from(bookings)
      .innerJoin(occurrences, and(eq(occurrences.id, bookings.occurrenceId), eq(occurrences.organizationId, organizationId)))
      .where(
        and(
          eq(bookings.organizationId, organizationId),
          isNull(occurrences.cancelledAt),
          'id' in session
            ? eq(occurrences.id, session.id)
            : and(
                eq(occurrences.programId, session.programId),
                eq(occurrences.hostId, session.hostId),
                eq(occurrences.startsAt, session.startsAt),
              ),
          eq(bookings.memberId, memberId),
          isNull(bookings.cancelledAt),
          or(isNotNull(bookings.confirmedAt), gt(bookings.heldUntil, nowIso)),
        ),
      )
      .limit(1),
  )
  return rows.length > 0
})

const isRepeat = Effect.fnUntraced(function* (table: typeof sales | typeof checkouts, organizationId: string, key: string) {
  const database = yield* Database
  const rows = yield* database.query((db) =>
    db
      .select({ id: table.id })
      .from(table)
      .where(and(eq(table.organizationId, organizationId), eq(table.idempotencyKey, key)))
      .limit(1),
  )
  return rows.length > 0
})

export const askBooking = Effect.fn('Decisions.askBooking')(function* (
  organizationId: string,
  memberId: string,
  session: Session,
  nowIso: string,
) {
  const asked: Asked[] = (yield* hasBooking(organizationId, memberId, session, nowIso)) ? [] : [{ on: 'booking', memberId, session }]
  return asked
})

const isOnSite = Effect.fnUntraced(function* (organizationId: string, priceIds: readonly string[], session: Session | null) {
  const database = yield* Database
  const offered = yield* database.query((db) =>
    db
      .select({ id: prices.id })
      .from(prices)
      .innerJoin(productVariants, and(eq(productVariants.id, prices.variantId), eq(productVariants.organizationId, organizationId)))
      .innerJoin(products, and(eq(products.id, productVariants.productId), eq(products.organizationId, organizationId)))
      .where(and(eq(prices.organizationId, organizationId), inArray(prices.id, [...priceIds]), eq(products.published, true))),
  )
  if (offered.length < new Set(priceIds).size) return false
  if (!session || !('id' in session)) return true
  const [open] = yield* database.query((db) =>
    db
      .select({ id: occurrences.id })
      .from(occurrences)
      .innerJoin(programs, and(eq(programs.id, occurrences.programId), eq(programs.organizationId, organizationId)))
      .where(and(eq(occurrences.organizationId, organizationId), eq(occurrences.id, session.id), eq(programs.published, true)))
      .limit(1),
  )
  return open !== undefined
})

export const askSale = Effect.fn('Decisions.askSale')(function* (
  organizationId: string,
  sale: {
    memberId: string
    priceIds: readonly string[]
    session: Session | null
    attendees: unknown
    key: string
    through: 'desk' | 'site'
  },
) {
  if (yield* isRepeat(sale.through === 'desk' ? sales : checkouts, organizationId, sale.key)) return []
  const { memberId, session } = sale
  // WHY: A reason names what it is about. The site hides what is not published, so the sale itself must refuse it first.
  if (sale.through === 'site' && !(yield* isOnSite(organizationId, sale.priceIds, session))) return []
  const buys = sale.priceIds.map((priceId): Asked => ({ on: 'sale', memberId, priceId }))
  return session ? [...buys, ...listAttendees(sale).map((id): Asked => ({ on: 'booking', memberId: id, session }))] : buys
})

export const askRenewal = Effect.fn('Decisions.askRenewal')(function* (organizationId: string, memberId: string, key: string) {
  if (yield* isRepeat(sales, organizationId, key)) return []
  const line = yield* loadRenewedLine(organizationId, memberId)
  const asked: Asked[] = line ? [{ on: 'sale', memberId, priceId: line.priceId }] : []
  return asked
})

// WHY: A member on the site cannot buy for another member, so the reason must never tell them about one.
function listAttendees({ memberId, attendees, through }: { memberId: string; attendees: unknown; through: 'desk' | 'site' }): string[] {
  if (!Array.isArray(attendees) || attendees.length === 0) return [memberId]
  const ids = attendees.flatMap((attendee: { self?: unknown; member_id?: unknown } | null) => {
    if (attendee?.self === true) return [memberId]
    return typeof attendee?.member_id === 'string' && attendee.member_id.trim() ? [attendee.member_id.trim()] : []
  })
  return [...new Set(ids)].filter((id) => through === 'desk' || id === memberId)
}
