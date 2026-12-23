import { and, eq, gt, isNotNull, isNull, notExists } from 'drizzle-orm'
import { DateTime, Effect, Option, Predicate } from 'effect'
import { loadActiveStaff } from '../../../directory/staff.ts'
import type { OrganizationRow } from '../../../directory/schema.ts'
import { apiError } from '../../../http/errors.ts'
import { dayInTimeZone } from '../../../http/time.ts'
import { Database, transact } from '../../db/client.ts'
import {
  bookings,
  fulfillments,
  type OccurrenceRow,
  occurrences,
  programHosts,
  type ProgramRow,
  saleLineItems,
  sales,
} from '../../db/schema.ts'
import { requireProgramById } from '../queries.ts'
import { loadOpenTimes } from './load.ts'
import { readDay } from './periods.ts'

export interface OpenTime {
  programId: string
  hostId: string
  startsAt: string
}

export const loadAppointmentHosts = Effect.fn('Availability.loadAppointmentHosts')(function* (
  organizationId: string,
  program: ProgramRow,
) {
  if (program.kind !== 'appointment') return []
  const active = yield* loadActiveStaff(organizationId)
  const database = yield* Database
  const rows = yield* database.query((db) =>
    db
      .select({ hostId: programHosts.organizationMembershipId })
      .from(programHosts)
      .where(and(eq(programHosts.organizationId, organizationId), eq(programHosts.programId, program.id))),
  )
  return active.filter(({ id }) => rows.some(({ hostId }) => hostId === id))
})

export const readOpenTime = Effect.fn('Availability.readOpenTime')(function* (organizationId: string, value: unknown) {
  const raw = Predicate.isObject(value) ? (value as Record<string, unknown>) : {}
  const starts = Predicate.isString(raw.starts_at) ? DateTime.make(raw.starts_at) : Option.none()
  if (!Predicate.isString(raw.program_id) || !Predicate.isString(raw.host_id) || Option.isNone(starts)) {
    return yield* apiError(400, 'bad_request', 'open_time needs program_id, host_id, and starts_at.')
  }
  const program = yield* requireProgramById(organizationId, raw.program_id)
  const hosts = yield* loadAppointmentHosts(organizationId, program)
  const host = hosts.find(({ id }) => id === raw.host_id)
  if (!host) return yield* apiError(422, 'occurrence_unavailable', 'This person does not take these appointments.')
  return { programId: program.id, hostId: host.id, startsAt: DateTime.formatIso(DateTime.toUtc(starts.value)) }
})

export const findOpenTime = Effect.fn('Availability.findOpenTime')(function* (
  organization: OrganizationRow,
  { programId, hostId, startsAt }: OpenTime,
  memberId: string,
  now: DateTime.Utc,
) {
  const database = yield* Database
  const program = yield* requireProgramById(organization.id, programId)
  const [booked] = yield* database.query((db) =>
    db
      .select({ occurrence: occurrences })
      .from(occurrences)
      .innerJoin(
        bookings,
        and(eq(bookings.occurrenceId, occurrences.id), eq(bookings.memberId, memberId), isNull(bookings.cancelledAt)),
      )
      .where(
        and(
          eq(occurrences.organizationId, organization.id),
          eq(occurrences.programId, programId),
          eq(occurrences.hostId, hostId),
          eq(occurrences.startsAt, startsAt),
          isNull(occurrences.cancelledAt),
        ),
      )
      .limit(1),
  )
  if (booked) return { program, occurrence: booked.occurrence, isNew: false }

  const day = readDay(dayInTimeZone(DateTime.makeUnsafe(startsAt), organization.timezone))!
  const open = yield* loadOpenTimes(organization, program, [hostId], { from: day, days: 1 }, now)
  const match = open.find((time) => time.startsAt === startsAt)
  if (!match) return yield* apiError(422, 'occurrence_unavailable', 'This time is no longer open. Choose another one.')
  const nowIso = DateTime.formatIso(now)
  const occurrence: OccurrenceRow = {
    id: crypto.randomUUID(),
    organizationId: organization.id,
    programId,
    hostId,
    startsAt,
    endsAt: match.endsAt,
    capacity: program.capacity,
    cancelledAt: null,
    cancelReason: null,
    createdAt: nowIso,
    updatedAt: nowIso,
  }
  return { program, occurrence, isNew: true }
})

export const claimOpenTime = Effect.fn('Availability.claimOpenTime')(function* (
  organization: OrganizationRow,
  time: OpenTime,
  memberId: string,
  now: DateTime.Utc,
) {
  const { occurrence, isNew } = yield* findOpenTime(organization, time, memberId, now)
  if (isNew) {
    const database = yield* Database
    yield* database.query((db) => db.insert(occurrences).values(occurrence))
  }
  return occurrence.id
}, transact)

// WHY: A session made from an open time exists for its booking, or for a ticket sale that is not delivered yet.
export const releaseOpenTimes = Effect.fn('Availability.releaseOpenTimes')(function* (
  organizationId: string,
  nowIso: string,
) {
  const database = yield* Database
  yield* database.query((db) =>
    db
      .update(occurrences)
      .set({ cancelledAt: nowIso, cancelReason: 'The booking was cancelled.', updatedAt: nowIso })
      .where(
        and(
          eq(occurrences.organizationId, organizationId),
          isNotNull(occurrences.hostId),
          isNull(occurrences.cancelledAt),
          gt(occurrences.startsAt, nowIso),
          notExists(
            db
              .select({ id: bookings.id })
              .from(bookings)
              .where(and(eq(bookings.occurrenceId, occurrences.id), isNull(bookings.cancelledAt))),
          ),
          notExists(
            db
              .select({ id: sales.id })
              .from(sales)
              .where(
                and(
                  eq(sales.occurrenceId, occurrences.id),
                  isNull(sales.voidedAt),
                  notExists(
                    db
                      .select({ id: fulfillments.id })
                      .from(fulfillments)
                      .innerJoin(saleLineItems, eq(saleLineItems.id, fulfillments.saleLineItemId))
                      .where(eq(saleLineItems.saleId, sales.id)),
                  ),
                ),
              ),
          ),
        ),
      ),
  )
}, transact)
