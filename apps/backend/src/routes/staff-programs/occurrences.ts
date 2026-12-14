import type { Schemas } from '@flowfokus/api'
import { and, eq } from 'drizzle-orm'
import { DateTime, Effect, Predicate } from 'effect'
import { Hono } from 'hono'
import { Database } from '../../db/client.ts'
import { bookings, occurrences, programs } from '../../db/schema.ts'
import {
  cancelOccurrenceRecord,
  getMemberRightsForOccurrence,
  loadMemberById,
  loadOccurrenceRoster,
  loadTicketPricesForProgram,
  releaseExpiredHoldForMember,
} from '../../domain/bookings/index.ts'
import { fillingBookingCondition } from '../../domain/queries.ts'
import { serializeBookings } from '../../domain/serializers/index.ts'
import type { AppContext } from '../../env.ts'
import { getActor, getStaffOrganization, requirePermission } from '../../http/auth.ts'
import { apiError } from '../../http/errors.ts'
import { readJsonObject } from '../../http/idempotency.ts'
import { effectHandler } from '../../http/runtime.ts'

export const staffOccurrenceRoutes = new Hono<AppContext>()

staffOccurrenceRoutes.get(
  '/occurrences/:id',
  requirePermission('programs:read'),
  effectHandler((c) =>
    Effect.gen(function* () {
      const organization = yield* getStaffOrganization(c)
      const nowIso = DateTime.formatIso(yield* DateTime.now)
      const roster = yield* loadOccurrenceRoster(organization.id, c.req.param('id'), nowIso)
      return c.json({ data: roster })
    }),
  ),
)

staffOccurrenceRoutes.post(
  '/occurrences/:id/cancel',
  requirePermission('programs:manage'),
  effectHandler((c) =>
    Effect.gen(function* () {
      const database = yield* Database
      const organization = yield* getStaffOrganization(c)
      const actor = yield* getActor(c)
      const body = yield* readJsonObject(c)
      const reason = Predicate.isString(body.reason) ? body.reason : ''
      const occurrenceId = c.req.param('id')

      const rows = yield* database.query((db) =>
        db
          .select()
          .from(occurrences)
          .where(and(eq(occurrences.organizationId, organization.id), eq(occurrences.id, occurrenceId)))
          .limit(1),
      )
      const occurrence = rows[0]
      if (!occurrence) return yield* apiError(404, 'not_found', 'The record was not found.')

      const nowIso = DateTime.formatIso(yield* DateTime.now)
      yield* cancelOccurrenceRecord(organization.id, occurrence, actor.id, reason, nowIso)
      const roster = yield* loadOccurrenceRoster(organization.id, occurrence.id, nowIso)
      return c.json({ data: roster })
    }),
  ),
)

staffOccurrenceRoutes.get(
  '/occurrences/:id/options',
  requirePermission('programs:read'),
  effectHandler((c) =>
    Effect.gen(function* () {
      const database = yield* Database
      const organization = yield* getStaffOrganization(c)
      const occurrenceId = c.req.param('id')
      const memberId = c.req.query('member_id')?.trim() ?? ''
      if (!memberId) return yield* apiError(400, 'bad_request', 'member_id is required.')

      const occRows = yield* database.query((db) =>
        db
          .select({ occurrence: occurrences, program: programs })
          .from(occurrences)
          .innerJoin(programs, and(eq(programs.id, occurrences.programId), eq(programs.organizationId, organization.id)))
          .where(and(eq(occurrences.organizationId, organization.id), eq(occurrences.id, occurrenceId)))
          .limit(1),
      )
      const match = occRows[0]
      if (!match) return yield* apiError(404, 'not_found', 'The record was not found.')

      const member = yield* loadMemberById(organization.id, memberId)
      const nowIso = DateTime.formatIso(yield* DateTime.now)
      const currentBookingRow = yield* releaseExpiredHoldForMember(organization.id, occurrenceId, member.id, nowIso)

      const [rights, ticketPrices, occBookings] = yield* Effect.all(
        [
          getMemberRightsForOccurrence(organization.id, member.id, match.occurrence, match.program, nowIso),
          loadTicketPricesForProgram(organization.id, match.program.id),
          database.query((db) =>
            db
              .select({ id: bookings.id })
              .from(bookings)
              .where(and(fillingBookingCondition(organization.id, nowIso), eq(bookings.occurrenceId, occurrenceId))),
          ),
        ],
        { concurrency: 'unbounded' },
      )

      const taken = occBookings.length
      const spotsLeft = Math.max(match.occurrence.capacity - taken, 0)
      const serializedCurrent = currentBookingRow
        ? ((yield* serializeBookings(organization.id, [currentBookingRow], nowIso)).member[0] ?? null)
        : null

      const data: Schemas['StaffBookingOptions'] = {
        occurrence: {
          id: match.occurrence.id,
          program_id: match.occurrence.programId,
          starts_at: match.occurrence.startsAt,
          ends_at: match.occurrence.endsAt,
          capacity: match.occurrence.capacity,
          spots_taken: taken,
          spots_left: spotsLeft,
          bookable: match.occurrence.cancelledAt === null && match.occurrence.startsAt > nowIso && spotsLeft > 0,
          cancelled_at: match.occurrence.cancelledAt,
          cancel_reason: match.occurrence.cancelReason,
        },
        member: { id: member.id, name: member.name, email: member.email },
        rights,
        ticket_prices: ticketPrices,
        booking: serializedCurrent,
      }
      return c.json({ data })
    }),
  ),
)
