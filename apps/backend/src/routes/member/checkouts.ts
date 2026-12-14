import { DateTime, Effect, Predicate } from 'effect'
import { Hono } from 'hono'
import {
  cancelMemberCheckout,
  completeCheckoutRecord,
  createMemberCheckout,
  requireMemberCheckout,
} from '../../domain/checkouts/index.ts'
import { loadCheckout } from '../../domain/serializers/index.ts'
import { ApiEnv, type AppContext, isTestPaymentsEnabled } from '../../env.ts'
import { getMember, getStaffOrganization, requireMember } from '../../http/auth.ts'
import { apiError } from '../../http/errors.ts'
import { readJsonObject, requireIdempotencyKey } from '../../http/idempotency.ts'
import { rateLimit } from '../../http/rate-limit.ts'
import { effectHandler } from '../../http/runtime.ts'

export const memberCheckoutRoutes = new Hono<AppContext>()

memberCheckoutRoutes.post(
  '/checkouts',
  requireMember,
  rateLimit('MEMBER_CHECKOUT_RATE_LIMIT', (c) => c.get('member')?.id),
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

memberCheckoutRoutes.get(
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

memberCheckoutRoutes.post(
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

memberCheckoutRoutes.post(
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
