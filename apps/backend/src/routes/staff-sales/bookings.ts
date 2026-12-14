import { DateTime, Effect, Predicate } from 'effect'
import { Hono } from 'hono'
import {
  attendBookingRecord,
  bookMemberWithEntitlement,
  cancelBookingRecord,
  loadMemberById,
  loadOccurrenceRoster,
} from '../../domain/bookings/index.ts'
import { requireBookingById } from '../../domain/queries.ts'
import type { AppContext } from '../../env.ts'
import { getActor, getStaffOrganization, requirePermission } from '../../http/auth.ts'
import { apiError } from '../../http/errors.ts'
import { readJsonObject } from '../../http/idempotency.ts'
import { effectHandler } from '../../http/runtime.ts'

export const staffBookingRoutes = new Hono<AppContext>()

staffBookingRoutes.post(
  '/bookings',
  requirePermission('bookings:create'),
  effectHandler((c) =>
    Effect.gen(function* () {
      const organization = yield* getStaffOrganization(c)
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

      const roster = yield* loadOccurrenceRoster(organization.id, occurrenceId, nowIso)
      return c.json({ data: roster }, created ? 201 : 200)
    }),
  ),
)

staffBookingRoutes.post(
  '/bookings/:id/cancel',
  requirePermission('bookings:manage'),
  effectHandler((c) =>
    Effect.gen(function* () {
      const organization = yield* getStaffOrganization(c)
      const actor = yield* getActor(c)
      const body = yield* readJsonObject(c)
      const booking = yield* requireBookingById(organization.id, c.req.param('id'))

      const nowIso = DateTime.formatIso(yield* DateTime.now)
      yield* cancelBookingRecord(organization.id, booking, {
        actorUserId: actor.id,
        reason: Predicate.isString(body.reason) ? body.reason : '',
        nowIso,
        returnUse: body.return_use !== false,
        byMember: false,
        force: false,
      })

      const roster = yield* loadOccurrenceRoster(organization.id, booking.occurrenceId, nowIso)
      return c.json({ data: roster })
    }),
  ),
)

staffBookingRoutes.post(
  '/bookings/:id/attend',
  requirePermission('bookings:manage'),
  effectHandler((c) =>
    Effect.gen(function* () {
      const organization = yield* getStaffOrganization(c)
      const actor = yield* getActor(c)
      const booking = yield* requireBookingById(organization.id, c.req.param('id'))

      const nowIso = DateTime.formatIso(yield* DateTime.now)
      yield* attendBookingRecord(organization.id, booking, actor.id, nowIso)
      const roster = yield* loadOccurrenceRoster(organization.id, booking.occurrenceId, nowIso)
      return c.json({ data: roster })
    }),
  ),
)
