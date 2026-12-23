import type { Schemas } from '@flowfokus/api'
import { and, eq } from 'drizzle-orm'
import { DateTime, Effect, Predicate } from 'effect'
import { Hono } from 'hono'
import { Database } from '../../db/client.ts'
import { bookings, locations, occurrences, programs } from '../../db/schema.ts'
import {
  bookMemberWithEntitlement,
  cancelBookingRecord,
  countFillingBookings,
  getMemberRightsForOccurrence,
  loadSessionHosts,
  loadRecentBookings,
  loadTicketPricesForProgram,
  releaseExpiredHoldForMember,
} from '../../domain/bookings/index.ts'
import { askBooking, decideThen } from '../../domain/decisions/index.ts'
import { loadFormsToAsk, recordBookingAnswers, serializeForm } from '../../domain/forms/index.ts'
import { serializeBookings } from '../../domain/serializers/index.ts'
import { getMember, requireMember } from '../../auth.ts'
import { apiError } from '../../../http/errors.ts'
import { readJsonObject } from '../../../http/idempotency.ts'
import { dayInTimeZone } from '../../../http/time.ts'
import { detectForms } from '../detect-forms.ts'
import { type AppContext, effectHandler, transactionHandler } from '../../runtime.ts'

export const memberBookingRoutes = new Hono<AppContext>()

memberBookingRoutes.get(
  '/occurrences/:id',
  requireMember,
  detectForms,
  effectHandler((c) =>
    Effect.gen(function* () {
      const database = yield* Database
      const organization = c.env.caller.organization
      const member = yield* getMember(c)
      const occurrenceId = c.req.param('id')
      const nowIso = DateTime.formatIso(yield* DateTime.now)

      const rows = yield* database.query((db) =>
        db
          .select({ occurrence: occurrences, program: programs, location: locations })
          .from(occurrences)
          .innerJoin(
            programs,
            and(
              eq(programs.id, occurrences.programId),
              eq(programs.organizationId, organization.id),
              eq(programs.published, true),
            ),
          )
          .innerJoin(locations, and(eq(locations.id, programs.locationId), eq(locations.organizationId, organization.id)))
          .where(and(eq(occurrences.organizationId, organization.id), eq(occurrences.id, occurrenceId)))
          .limit(1),
      )
      const match = rows[0]
      if (!match) return yield* apiError(404, 'not_found', 'The record was not found.')

      const currentBookingRow = yield* releaseExpiredHoldForMember(organization.id, occurrenceId, member.id, nowIso)
      const [rights, ticketPrices, hostsOf, taken] = yield* Effect.all(
        [
          getMemberRightsForOccurrence(organization.id, member.id, match.occurrence, match.program, nowIso),
          loadTicketPricesForProgram(organization.id, match.program.id),
          loadSessionHosts(organization.id),
          countFillingBookings(organization.id, occurrenceId, nowIso),
        ],
      )

      const hosts = hostsOf(match.occurrence)
      const spotsLeft = Math.max(match.occurrence.capacity - taken, 0)
      const cancelled = match.occurrence.cancelledAt !== null
      const serializedCurrent = currentBookingRow
        ? ((yield* serializeBookings(organization.id, [currentBookingRow], nowIso)).member[0] ?? null)
        : null

      const forms = c.get('hasForms') ? yield* loadFormsToAsk(organization.id, member.id, match.program.id) : []

      const data: Schemas['MemberBookingOptions'] = {
        occurrence: {
          id: match.occurrence.id,
          program_id: match.occurrence.programId,
          starts_at: match.occurrence.startsAt,
          ends_at: match.occurrence.endsAt,
          capacity: match.occurrence.capacity,
          spots_left: spotsLeft,
          bookable: !cancelled && match.occurrence.startsAt > nowIso && spotsLeft > 0,
          cancelled,
        },
        program: {
          id: match.program.id,
          name: match.program.name,
          description: match.program.description,
          kind: match.program.kind,
          location_name: match.location.name,
          duration_minutes: match.program.durationMinutes,
          host_name: hosts.length > 0 ? hosts.map((h) => h.name).join(', ') : null,
        },
        rights,
        ticket_prices: ticketPrices,
        booking: serializedCurrent,
        forms: forms.map(serializeForm),
      }
      return c.json({ data })
    }),
  ),
)

memberBookingRoutes.get(
  '/bookings',
  requireMember,
  effectHandler((c) =>
    Effect.gen(function* () {
      const organization = c.env.caller.organization
      const member = yield* getMember(c)
      const nowIso = DateTime.formatIso(yield* DateTime.now)

      const rows = yield* loadRecentBookings(organization.id, member.id, nowIso)
      const serialized = yield* serializeBookings(organization.id, rows, nowIso)
      return c.json({ data: serialized.member })
    }),
  ),
)

memberBookingRoutes.post(
  '/bookings',
  requireMember,
  detectForms,
  effectHandler((c) =>
    Effect.gen(function* () {
      const body = yield* readJsonObject(c)
      const database = yield* Database
      const organization = c.env.caller.organization
      const member = yield* getMember(c)
      const occurrenceId = Predicate.isString(body.occurrence_id) ? body.occurrence_id : ''
      const entitlementId = Predicate.isString(body.entitlement_id) ? body.entitlement_id : ''
      if (!occurrenceId || !entitlementId) {
        return yield* apiError(400, 'bad_request', 'occurrence_id and entitlement_id are required.')
      }

      const publishedOcc = yield* database.query((db) =>
        db
          .select({ id: occurrences.id, programId: occurrences.programId })
          .from(occurrences)
          .innerJoin(
            programs,
            and(
              eq(programs.id, occurrences.programId),
              eq(programs.organizationId, organization.id),
              eq(programs.published, true),
            ),
          )
          .where(and(eq(occurrences.organizationId, organization.id), eq(occurrences.id, occurrenceId)))
          .limit(1),
      )
      if (!publishedOcc[0]) return yield* apiError(404, 'not_found', 'The record was not found.')

      const now = yield* DateTime.now
      const nowIso = DateTime.formatIso(now)
      const program = publishedOcc[0].programId
      const book = Effect.gen(function* () {
        const booked = yield* bookMemberWithEntitlement(
          organization,
          member,
          occurrenceId,
          entitlementId,
          null,
          nowIso,
        )
        if (booked.created && c.get('hasForms')) {
          yield* recordBookingAnswers(
            {
              organizationId: organization.id,
              memberId: member.id,
              programId: program,
              bookingIds: [booked.bookingId],
            },
            body.answers,
            nowIso,
          )
        }
        return booked
      })
      const { bookingId, created } = yield* decideThen(
        {
          organization,
          moment: { nowIso, today: dayInTimeZone(now, organization.timezone) },
          showCause: false,
          asked: askBooking(organization.id, member.id, { id: occurrenceId }, nowIso),
        },
        book,
      )

      const bookingRows = yield* database.query((db) =>
        db.select().from(bookings).where(eq(bookings.id, bookingId)).limit(1),
      )
      const serialized = yield* serializeBookings(organization.id, bookingRows, nowIso)
      return c.json({ data: serialized.member[0] }, created ? 201 : 200)
    }),
  ),
)

memberBookingRoutes.post(
  '/bookings/:id/cancel',
  requireMember,
  transactionHandler((c) =>
    Effect.gen(function* () {
      const database = yield* Database
      const organization = c.env.caller.organization
      const member = yield* getMember(c)
      const bookingId = c.req.param('id')

      const rows = yield* database.query((db) =>
        db
          .select()
          .from(bookings)
          .where(
            and(
              eq(bookings.organizationId, organization.id),
              eq(bookings.holderMemberId, member.id),
              eq(bookings.id, bookingId),
            ),
          )
          .limit(1),
      )
      const booking = rows[0]
      if (!booking) return yield* apiError(404, 'not_found', 'The record was not found.')

      const nowIso = DateTime.formatIso(yield* DateTime.now)
      yield* cancelBookingRecord(organization.id, booking, {
        actorUserId: null,
        reason: 'Cancelled by the member.',
        nowIso,
        returnUse: true,
        byMember: true,
      })

      const updated = yield* database.query((db) =>
        db.select().from(bookings).where(eq(bookings.id, booking.id)).limit(1),
      )
      const serialized = yield* serializeBookings(organization.id, updated, nowIso)
      return c.json({ data: serialized.member[0] })
    }),
  ),
)
