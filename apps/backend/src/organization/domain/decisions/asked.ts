import { and, eq, gt, isNotNull, isNull, or } from 'drizzle-orm'
import { Effect } from 'effect'
import { Database } from '../../db/client.ts'
import { bookings, checkouts, sales } from '../../db/schema.ts'
import type { Asked } from './questions.ts'

type Session = Extract<Asked, { on: 'booking' }>['session']

// WHY: Asking again for a request that succeeded already must return its result, whatever the code would say now.
const hasBooking = Effect.fnUntraced(function* (organizationId: string, memberId: string, session: Session, nowIso: string) {
  if (!('id' in session)) return false
  const database = yield* Database
  const rows = yield* database.query((db) =>
    db
      .select({ id: bookings.id })
      .from(bookings)
      .where(
        and(
          eq(bookings.organizationId, organizationId),
          eq(bookings.occurrenceId, session.id),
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
  const buys = sale.priceIds.map((priceId): Asked => ({ on: 'sale', memberId, priceId }))
  return session ? [...buys, ...listAttendees(sale).map((id): Asked => ({ on: 'booking', memberId: id, session }))] : buys
})

function listAttendees({ memberId, attendees }: { memberId: string; attendees: unknown }): string[] {
  if (!Array.isArray(attendees) || attendees.length === 0) return [memberId]
  const ids = attendees.flatMap((attendee: { self?: unknown; member_id?: unknown } | null) => {
    if (attendee?.self === true) return [memberId]
    return typeof attendee?.member_id === 'string' && attendee.member_id.trim() ? [attendee.member_id.trim()] : []
  })
  return [...new Set(ids)]
}
