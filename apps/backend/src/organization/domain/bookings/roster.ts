import type { Schemas } from '@flowfokus/api'
import { and, asc, eq } from 'drizzle-orm'
import { Effect } from 'effect'
import { Database } from '../../db/client.ts'
import { bookings, locations, occurrences, programs } from '../../db/schema.ts'
import { apiError } from '../../../http/errors.ts'
import { loadReservedSpots } from '../availability/index.ts'
import { serializeBookings } from '../serializers/index.ts'
import { loadSessionHosts } from './occupancy.ts'

export const loadOccurrenceRoster = Effect.fn('Bookings.loadOccurrenceRoster')(function* (
  organizationId: string,
  occurrenceId: string,
  nowIso: string,
) {
  const database = yield* Database
  const rows = yield* database.query((db) =>
    db
      .select({
        occurrence: occurrences,
        program: programs,
        location: locations,
      })
      .from(occurrences)
      .innerJoin(programs, and(eq(programs.id, occurrences.programId), eq(programs.organizationId, organizationId)))
      .innerJoin(locations, and(eq(locations.id, programs.locationId), eq(locations.organizationId, organizationId)))
      .where(and(eq(occurrences.organizationId, organizationId), eq(occurrences.id, occurrenceId)))
      .limit(1),
  )
  const match = rows[0]
  if (!match) return yield* apiError(404, 'not_found', 'The record was not found.')

  const [occBookings, hostsOf, reserved] = yield* Effect.all(
    [
      database.query((db) =>
        db
          .select()
          .from(bookings)
          .where(and(eq(bookings.organizationId, organizationId), eq(bookings.occurrenceId, occurrenceId)))
          .orderBy(asc(bookings.createdAt), asc(bookings.id)),
      ),
      loadSessionHosts(organizationId),
      loadReservedSpots(organizationId),
    ],
  )

  const taken = occBookings.filter(
    (b) => b.cancelledAt === null && (b.confirmedAt !== null || (b.heldUntil !== null && b.heldUntil > nowIso)),
  ).length
  const spotsLeft = Math.max(match.occurrence.capacity - taken - (reserved.get(occurrenceId) ?? 0), 0)
  const cancelled = match.occurrence.cancelledAt !== null
  const started = match.occurrence.startsAt <= nowIso
  const hosts = hostsOf(match.occurrence)
  const serialized = yield* serializeBookings(organizationId, occBookings, nowIso)

  const roster: Schemas['Roster'] = {
    id: match.occurrence.id,
    program_id: match.occurrence.programId,
    starts_at: match.occurrence.startsAt,
    ends_at: match.occurrence.endsAt,
    capacity: match.occurrence.capacity,
    spots_taken: taken,
    spots_left: spotsLeft,
    bookable: !cancelled && !started && spotsLeft > 0,
    cancelled_at: match.occurrence.cancelledAt,
    cancel_reason: match.occurrence.cancelReason,
    program: {
      id: match.program.id,
      name: match.program.name,
      description: match.program.description,
      kind: match.program.kind,
      location_id: match.program.locationId,
      location_name: match.location.name,
      capacity: match.program.capacity,
      duration_minutes: match.program.durationMinutes,
      host_name: hosts.length > 0 ? hosts.map((h) => h.name).join(', ') : null,
      hosts,
      published: match.program.published,
      created_at: match.program.createdAt,
    },
    bookings: serialized.staff,
  }
  return roster
})
