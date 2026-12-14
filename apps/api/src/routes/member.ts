import type { Schemas } from '@flowfokus/api'
import { and, desc, eq, isNotNull, or } from 'drizzle-orm'
import { DateTime, Effect, Predicate } from 'effect'
import { Hono } from 'hono'
import { Database } from '../db/client.ts'
import { bookings, locations, memberLinkCodes, members, occurrences, programs } from '../db/schema.ts'
import { ApiEnv, type AppContext, isTestPaymentsEnabled } from '../env.ts'
import {
  getActor,
  getMember,
  getStaffOrganization,
  requireMember,
  requireMemberUser,
} from '../http/auth.ts'
import { apiError } from '../http/errors.ts'
import { readJsonObject, requireIdempotencyKey } from '../http/idempotency.ts'
import { effectHandler } from '../http/runtime.ts'
import {
  bookMemberWithEntitlement,
  cancelBookingRecord,
  countFillingBookings,
  getMemberRightsForOccurrence,
  loadProgramHostsMap,
  loadTicketPricesForProgram,
  releaseExpiredHoldForMember,
} from '../domain/bookings.ts'
import {
  cancelMemberCheckout,
  completeCheckoutRecord,
  createMemberCheckout,
  requireMemberCheckout,
} from '../domain/checkouts.ts'
import { digestLinkCode } from '../domain/member-links.ts'
import { loadCheckout, loadMemberDetail, serializeBookings, toProgramKind } from '../domain/serializers.ts'

export const memberRoutes = new Hono<AppContext>()

memberRoutes.post(
  '/link',
  requireMemberUser,
  effectHandler((c) =>
    Effect.gen(function* () {
      const database = yield* Database
      const organization = yield* getStaffOrganization(c)
      const user = yield* getActor(c)
      const body = yield* readJsonObject(c)
      const code = Predicate.isString(body.code) ? body.code : ''
      const nowIso = DateTime.formatIso(yield* DateTime.now)
      const digest = yield* digestLinkCode(code)

      const codeRows = yield* database.query((db) =>
        db
          .select()
          .from(memberLinkCodes)
          .where(and(eq(memberLinkCodes.organizationId, organization.id), eq(memberLinkCodes.codeDigest, digest)))
          .limit(1),
      )
      const record = codeRows[0]
      if (!record || record.usedAt !== null || record.expiresAt <= nowIso) {
        return yield* apiError(
          422,
          'link_code_invalid',
          'This code is not valid or has expired. Ask the front desk for a new code.',
        )
      }

      const memberRows = yield* database.query((db) =>
        db
          .select()
          .from(members)
          .where(and(eq(members.organizationId, organization.id), eq(members.id, record.memberId)))
          .limit(1),
      )
      const member = memberRows[0]
      if (!member) {
        return yield* apiError(
          422,
          'link_code_invalid',
          'This code is not valid or has expired. Ask the front desk for a new code.',
        )
      }
      if (member.userId) {
        return yield* apiError(
          422,
          'member_already_linked',
          'This member record is already linked to another sign-in. Ask the front desk.',
        )
      }

      const alreadyLinked = yield* database.query((db) =>
        db
          .select({ id: members.id })
          .from(members)
          .where(and(eq(members.organizationId, organization.id), eq(members.userId, user.id)))
          .limit(1),
      )
      if (alreadyLinked[0]) {
        return yield* apiError(
          422,
          'member_already_linked',
          `Your sign-in is already linked to a member of ${organization.name}.`,
        )
      }

      yield* database.query((db) =>
        db.update(members).set({ userId: user.id, updatedAt: nowIso }).where(eq(members.id, member.id)),
      )
      yield* database.query((db) =>
        db
          .update(memberLinkCodes)
          .set({ usedAt: nowIso, usedByUserId: user.id, updatedAt: nowIso })
          .where(eq(memberLinkCodes.id, record.id)),
      )

      const { account } = yield* loadMemberDetail(organization.id, { ...member, userId: user.id }, nowIso)
      return c.json({ data: account }, 201)
    }),
  ),
)

memberRoutes.get(
  '/profile',
  requireMember,
  effectHandler((c) =>
    Effect.gen(function* () {
      const member = yield* getMember(c)
      const data: Schemas['Member'] = {
        id: member.id,
        name: member.name,
        email: member.email,
        created_at: member.createdAt,
      }
      return c.json({ data })
    }),
  ),
)

memberRoutes.get(
  '/account',
  requireMember,
  effectHandler((c) =>
    Effect.gen(function* () {
      const organization = yield* getStaffOrganization(c)
      const member = yield* getMember(c)
      const nowIso = DateTime.formatIso(yield* DateTime.now)
      const { account } = yield* loadMemberDetail(organization.id, member, nowIso)
      return c.json({ data: account })
    }),
  ),
)

memberRoutes.get(
  '/occurrences/:id',
  requireMember,
  effectHandler((c) =>
    Effect.gen(function* () {
      const database = yield* Database
      const organization = yield* getStaffOrganization(c)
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
      const [rights, ticketPrices, hostsMap, taken] = yield* Effect.all(
        [
          getMemberRightsForOccurrence(organization.id, member.id, match.occurrence, match.program, nowIso),
          loadTicketPricesForProgram(organization.id, match.program.id),
          loadProgramHostsMap(organization.id),
          countFillingBookings(organization.id, occurrenceId, nowIso),
        ],
        { concurrency: 'unbounded' },
      )

      const hosts = hostsMap.get(match.program.id) ?? []
      const spotsLeft = Math.max(match.occurrence.capacity - taken, 0)
      const cancelled = match.occurrence.cancelledAt !== null
      const serializedCurrent = currentBookingRow
        ? ((yield* serializeBookings(organization.id, [currentBookingRow], nowIso)).member[0] ?? null)
        : null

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
          kind: toProgramKind(match.program.kind) ?? 'group_class',
          location_name: match.location.name,
          duration_minutes: match.program.durationMinutes,
          host_name: hosts.length > 0 ? hosts.map((h) => h.name).join(', ') : null,
        },
        rights,
        ticket_prices: ticketPrices,
        booking: serializedCurrent,
      }
      return c.json({ data })
    }),
  ),
)

memberRoutes.get(
  '/bookings',
  requireMember,
  effectHandler((c) =>
    Effect.gen(function* () {
      const database = yield* Database
      const organization = yield* getStaffOrganization(c)
      const member = yield* getMember(c)
      const nowIso = DateTime.formatIso(yield* DateTime.now)

      const rows = yield* database.query((db) =>
        db
          .select()
          .from(bookings)
          .where(
            and(
              eq(bookings.organizationId, organization.id),
              isNotNull(bookings.confirmedAt),
              or(eq(bookings.memberId, member.id), eq(bookings.holderMemberId, member.id)),
            ),
          )
          .orderBy(desc(bookings.createdAt)),
      )

      const serialized = yield* serializeBookings(organization.id, rows, nowIso)
      return c.json({ data: serialized.member })
    }),
  ),
)

memberRoutes.post(
  '/bookings',
  requireMember,
  effectHandler((c) =>
    Effect.gen(function* () {
      const database = yield* Database
      const organization = yield* getStaffOrganization(c)
      const member = yield* getMember(c)
      const body = yield* readJsonObject(c)
      const occurrenceId = Predicate.isString(body.occurrence_id) ? body.occurrence_id : ''
      const entitlementId = Predicate.isString(body.entitlement_id) ? body.entitlement_id : ''
      if (!occurrenceId || !entitlementId) {
        return yield* apiError(400, 'bad_request', 'occurrence_id and entitlement_id are required.')
      }

      const publishedOcc = yield* database.query((db) =>
        db
          .select({ id: occurrences.id })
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

      const nowIso = DateTime.formatIso(yield* DateTime.now)
      const { bookingId, created } = yield* bookMemberWithEntitlement(
        organization,
        member,
        occurrenceId,
        entitlementId,
        null,
        nowIso,
      )

      const bookingRows = yield* database.query((db) =>
        db.select().from(bookings).where(eq(bookings.id, bookingId)).limit(1),
      )
      const serialized = yield* serializeBookings(organization.id, bookingRows, nowIso)
      return c.json({ data: serialized.member[0] }, created ? 201 : 200)
    }),
  ),
)

memberRoutes.post(
  '/bookings/:id/cancel',
  requireMember,
  effectHandler((c) =>
    Effect.gen(function* () {
      const database = yield* Database
      const organization = yield* getStaffOrganization(c)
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
        force: false,
      })

      const updated = yield* database.query((db) =>
        db.select().from(bookings).where(eq(bookings.id, booking.id)).limit(1),
      )
      const serialized = yield* serializeBookings(organization.id, updated, nowIso)
      return c.json({ data: serialized.member[0] })
    }),
  ),
)

memberRoutes.post(
  '/checkouts',
  requireMember,
  effectHandler((c) =>
    Effect.gen(function* () {
      const organization = yield* getStaffOrganization(c)
      const member = yield* getMember(c)
      const idempotencyKey = yield* requireIdempotencyKey(c)
      const body = yield* readJsonObject(c)
      const priceId = Predicate.isString(body.price_id) ? body.price_id : ''
      const occurrenceId =
        Predicate.isString(body.occurrence_id) && body.occurrence_id.trim() ? body.occurrence_id.trim() : null
      const quantity = Predicate.isNumber(body.quantity) ? body.quantity : 1
      const attendeesRaw = 'attendees' in body ? body.attendees : null

      if (!priceId) return yield* apiError(400, 'bad_request', 'price_id is required.')

      const now = yield* DateTime.now
      const { data, created } = yield* createMemberCheckout(
        organization,
        member,
        idempotencyKey,
        { priceId, occurrenceId, quantity, attendeesRaw },
        now,
      )
      return c.json({ data }, created ? 201 : 200)
    }),
  ),
)

memberRoutes.get(
  '/checkouts/:id',
  requireMember,
  effectHandler((c) =>
    Effect.gen(function* () {
      const env = yield* ApiEnv
      const organization = yield* getStaffOrganization(c)
      const member = yield* getMember(c)
      const checkout = yield* requireMemberCheckout(organization.id, member.id, c.req.param('id'))
      const nowIso = DateTime.formatIso(yield* DateTime.now)
      const data = yield* loadCheckout(organization.id, checkout.id, nowIso, isTestPaymentsEnabled(env))
      return c.json({ data })
    }),
  ),
)

memberRoutes.post(
  '/checkouts/:id/cancel',
  requireMember,
  effectHandler((c) =>
    Effect.gen(function* () {
      const organization = yield* getStaffOrganization(c)
      const member = yield* getMember(c)
      const nowIso = DateTime.formatIso(yield* DateTime.now)
      const data = yield* cancelMemberCheckout(organization.id, member.id, c.req.param('id'), nowIso)
      return c.json({ data })
    }),
  ),
)

memberRoutes.post(
  '/checkouts/:id/test_payment',
  requireMember,
  effectHandler((c) =>
    Effect.gen(function* () {
      const env = yield* ApiEnv
      const organization = yield* getStaffOrganization(c)
      const member = yield* getMember(c)
      const checkout = yield* requireMemberCheckout(organization.id, member.id, c.req.param('id'))

      const testPayments = isTestPaymentsEnabled(env)
      if (!testPayments || checkout.provider !== 'test') {
        return yield* apiError(404, 'not_found', 'Test payments are not available.')
      }

      const nowIso = DateTime.formatIso(yield* DateTime.now)
      yield* completeCheckoutRecord(organization.id, checkout, nowIso)
      const data = yield* loadCheckout(organization.id, checkout.id, nowIso, testPayments)
      return c.json({ data })
    }),
  ),
)
