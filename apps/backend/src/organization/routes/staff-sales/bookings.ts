import { DateTime, Effect, Predicate } from 'effect'
import { Hono } from 'hono'
import {
  attendBookingRecord,
  bookMemberWithEntitlement,
  cancelBookingRecord,
  loadMemberById,
} from '../../domain/bookings/index.ts'
import { transact } from '../../db/client.ts'
import { claimOpenTime, readOpenTime } from '../../domain/availability/index.ts'
import { askBooking, decideThen } from '../../domain/decisions/index.ts'
import { requireBookingById } from '../../domain/queries.ts'
import { getActor, getStaff, requirePermission } from '../../auth.ts'
import { apiError } from '../../../http/errors.ts'
import { dayInTimeZone } from '../../../http/time.ts'
import { readJsonObject } from '../../../http/idempotency.ts'
import { type AppContext, effectHandler } from '../../runtime.ts'
import { detectForms } from '../detect-forms.ts'
import { loadStaffRoster } from '../staff-roster.ts'

export const staffBookingRoutes = new Hono<AppContext>()

staffBookingRoutes.post(
  '/bookings',
  requirePermission('bookings:create'),
  detectForms,
  effectHandler((c) =>
    Effect.gen(function* () {
      const organization = c.env.caller.organization
      const actor = yield* getActor(c)
      const body = yield* readJsonObject(c)
      const memberId = Predicate.isString(body.member_id) ? body.member_id : ''
      const openTime = 'open_time' in body ? yield* readOpenTime(organization.id, body.open_time) : null
      const sessionId = Predicate.isString(body.occurrence_id) ? body.occurrence_id : ''
      const entitlementId = Predicate.isString(body.entitlement_id) ? body.entitlement_id : ''

      if (!memberId || !entitlementId || Boolean(sessionId) === Boolean(openTime)) {
        return yield* apiError(
          400,
          'bad_request',
          'member_id, entitlement_id, and one of occurrence_id and open_time are required.',
        )
      }

      const member = yield* loadMemberById(organization.id, memberId)
      const now = yield* DateTime.now
      const nowIso = DateTime.formatIso(now)
      const book = (openTime ? claimOpenTime(organization, openTime, member.id, now) : Effect.succeed(sessionId)).pipe(
        Effect.flatMap((id) => bookMemberWithEntitlement(organization, member, id, entitlementId, actor.id, nowIso)),
      )
      const { permissions } = yield* getStaff(c)
      const { created, occurrenceId } = yield* decideThen(
        {
          organization,
          moment: { nowIso, today: dayInTimeZone(now, organization.timezone) },
          showCause: permissions.includes('settings:manage'),
          asked: askBooking(organization.id, member.id, openTime ?? { id: sessionId }, nowIso),
        },
        book,
      )

      const roster = yield* loadStaffRoster(c, occurrenceId, nowIso)
      return c.json({ data: roster }, created ? 201 : 200)
    }),
  ),
)

staffBookingRoutes.post(
  '/bookings/:id/cancel',
  requirePermission('bookings:manage'),
  detectForms,
  effectHandler((c) =>
    Effect.gen(function* () {
      const organization = c.env.caller.organization
      const actor = yield* getActor(c)
      const body = yield* readJsonObject(c)
      const nowIso = DateTime.formatIso(yield* DateTime.now)
      const booking = yield* requireBookingById(organization.id, c.req.param('id')).pipe(
        Effect.tap((current) =>
          cancelBookingRecord(organization.id, current, {
            actorUserId: actor.id,
            reason: Predicate.isString(body.reason) ? body.reason : '',
            nowIso,
            returnUse: body.return_use !== false,
          }),
        ),
        transact,
      )

      const roster = yield* loadStaffRoster(c, booking.occurrenceId, nowIso)
      return c.json({ data: roster })
    }),
  ),
)

staffBookingRoutes.post(
  '/bookings/:id/attend',
  requirePermission('bookings:manage'),
  detectForms,
  effectHandler((c) =>
    Effect.gen(function* () {
      const organization = c.env.caller.organization
      const actor = yield* getActor(c)
      const nowIso = DateTime.formatIso(yield* DateTime.now)
      const booking = yield* requireBookingById(organization.id, c.req.param('id')).pipe(
        Effect.tap((current) => attendBookingRecord(organization.id, current, actor.id, nowIso)),
        transact,
      )
      const roster = yield* loadStaffRoster(c, booking.occurrenceId, nowIso)
      return c.json({ data: roster })
    }),
  ),
)
