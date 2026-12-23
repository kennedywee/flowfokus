import { DateTime, Effect, Predicate } from 'effect'
import { Hono } from 'hono'
import {
  cancelMemberCheckout,
  completeCheckoutRecord,
  createMemberCheckout,
  requireMemberCheckout,
} from '../../domain/checkouts/index.ts'
import { askSale, decideThen } from '../../domain/decisions/index.ts'
import { loadCheckout } from '../../domain/serializers/index.ts'
import { ApiEnv, isTestPaymentsEnabled } from '../../../env.ts'
import { getMember, requireMember } from '../../auth.ts'
import { apiError } from '../../../http/errors.ts'
import { dayInTimeZone } from '../../../http/time.ts'
import { readJsonObject, requireIdempotencyKey } from '../../../http/idempotency.ts'
import { detectForms } from '../detect-forms.ts'
import { type AppContext, effectHandler, transactionHandler } from '../../runtime.ts'

export const memberCheckoutRoutes = new Hono<AppContext>()

memberCheckoutRoutes.post(
  '/checkouts',
  requireMember,
  detectForms,
  effectHandler((c) =>
    Effect.gen(function* () {
      const organization = c.env.caller.organization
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
      const { data, created } = yield* decideThen(
        {
          organization,
          moment: { nowIso: DateTime.formatIso(now), today: dayInTimeZone(now, organization.timezone) },
          showCause: false,
          asked: askSale(organization.id, {
            memberId: member.id,
            priceIds: [priceId],
            session: occurrenceId ? { id: occurrenceId } : null,
            attendees: attendeesRaw,
            key: idempotencyKey,
            through: 'site',
          }),
        },
        createMemberCheckout(
          organization,
          member,
          idempotencyKey,
          { priceId, occurrenceId, quantity, attendeesRaw, answersRaw: body.answers, hasForms: c.get('hasForms') === true },
          now,
        ),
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
      const organization = c.env.caller.organization
      const member = yield* getMember(c)
      const checkout = yield* requireMemberCheckout(organization.id, member.id, c.req.param('id'))
      const nowIso = DateTime.formatIso(yield* DateTime.now)
      const data = yield* loadCheckout(organization.id, checkout.id, nowIso)
      return c.json({ data })
    }),
  ),
)

memberCheckoutRoutes.post(
  '/checkouts/:id/cancel',
  requireMember,
  transactionHandler((c) =>
    Effect.gen(function* () {
      const organization = c.env.caller.organization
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
  transactionHandler((c) =>
    Effect.gen(function* () {
      const env = yield* ApiEnv
      const organization = c.env.caller.organization
      const member = yield* getMember(c)
      const checkout = yield* requireMemberCheckout(organization.id, member.id, c.req.param('id'))

      const testPayments = isTestPaymentsEnabled(env)
      if (!testPayments || checkout.provider !== 'test') {
        return yield* apiError(404, 'not_found', 'Test payments are not available.')
      }

      const nowIso = DateTime.formatIso(yield* DateTime.now)
      yield* completeCheckoutRecord(organization.id, checkout, nowIso)
      const data = yield* loadCheckout(organization.id, checkout.id, nowIso)
      return c.json({ data })
    }),
  ),
)
