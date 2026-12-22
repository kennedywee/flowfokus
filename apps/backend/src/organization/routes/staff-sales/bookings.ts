import { DateTime, Effect, Predicate } from 'effect'
import { Hono } from 'hono'
import {
  attendBookingRecord,
  bookMemberWithEntitlement,
  cancelBookingRecord,
  loadMemberById,
} from '../../domain/bookings/index.ts'
import { transact } from '../../db/client.ts'
import { requireBookingById } from '../../domain/queries.ts'
import { getActor, requirePermission } from '../../auth.ts'
import { apiError } from '../../../http/errors.ts'
import { readJsonObject } from '../../../http/idempotency.ts'
import { type AppContext, effectHandler } from '../../runtime.ts'
import { detectForms } from '../forms-feature.ts'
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
      const occurrenceId = Predicate.isString(body.occurrence_id) ? body.occurrence_id : ''
      const entitlementId = Predicate.isString(body.entitlement_id) ? body.entitlement_id : ''

      if (!memberId || !occurrenceId || !entitlementId) {
        return yield* apiError(400, 'bad_request', 'member_id, occurrence_id, and entitlement_id are required.')
      }

      const member = yield* loadMemberById(organization.id, memberId)
      const nowIso = DateTime.formatIso(yield* DateTime.now)
      const { created } = yield* bookMemberWithEntitlement(
        organization,
        member,
        occurrenceId,
        entitlementId,
        actor.id,
        nowIso,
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
