import { DateTime, Effect, Predicate } from 'effect'
import { Hono } from 'hono'
import type { AppContext } from '../env.ts'
import { getActor, getStaffOrganization, requirePermission, requireStaff } from '../http/auth.ts'
import { apiError } from '../http/errors.ts'
import { readJsonObject, readOptionalJsonObject, requireIdempotencyKey } from '../http/idempotency.ts'
import { effectHandler } from '../http/runtime.ts'
import {
  attendBookingRecord,
  bookMemberWithEntitlement,
  cancelBookingRecord,
  loadMemberById,
  loadOccurrenceRoster,
} from '../domain/bookings.ts'
import { requireBookingById, requireSaleById } from '../domain/queries.ts'
import {
  fulfillSaleItems,
  recordDeskSale,
  recordSalePayment,
  recordSaleRefund,
  revokeSaleFulfillments,
  voidSaleRecord,
} from '../domain/sales.ts'
import { loadSales } from '../domain/serializers.ts'

export const staffSalesRoutes = new Hono<AppContext>()

staffSalesRoutes.use('*', requireStaff)

staffSalesRoutes.get(
  '/sales',
  requirePermission('purchases:read'),
  effectHandler((c) =>
    Effect.gen(function* () {
      const organization = yield* getStaffOrganization(c)
      const memberId = c.req.query('member_id')?.trim() || undefined
      const { staff } = yield* loadSales(organization.id, { memberId, limit: 100 })
      return c.json({ data: staff })
    }),
  ),
)

staffSalesRoutes.get(
  '/sales/:id',
  requirePermission('purchases:read'),
  effectHandler((c) =>
    Effect.gen(function* () {
      const organization = yield* getStaffOrganization(c)
      const { staff } = yield* loadSales(organization.id, { saleId: c.req.param('id') })
      if (!staff[0]) return yield* apiError(404, 'not_found', 'The record was not found.')
      return c.json({ data: staff[0] })
    }),
  ),
)

staffSalesRoutes.post(
  '/sales',
  requirePermission('purchases:create'),
  effectHandler((c) =>
    Effect.gen(function* () {
      const organization = yield* getStaffOrganization(c)
      const actor = yield* getActor(c)
      const idempotencyKey = yield* requireIdempotencyKey(c)
      const body = yield* readJsonObject(c)

      let lines: { price_id: string; quantity?: number }[] | null = null
      if ('lines' in body) {
        if (!Array.isArray(body.lines)) {
          return yield* apiError(422, 'validation_failed', 'Sale is invalid.', { lines: ['must be a list'] })
        }
        lines = body.lines
          .filter((item): item is Record<string, unknown> => Predicate.isObject(item))
          .map((item) => ({
            price_id: Predicate.isString(item.price_id) ? item.price_id : '',
            quantity: Predicate.isNumber(item.quantity) ? item.quantity : 1,
          }))
      }

      const nowIso = DateTime.formatIso(yield* DateTime.now)
      const { saleId, created } = yield* recordDeskSale(
        organization,
        actor.id,
        idempotencyKey,
        {
          memberId: Predicate.isString(body.member_id) ? body.member_id : '',
          locationId: Predicate.isString(body.location_id) ? body.location_id : '',
          priceId: Predicate.isString(body.price_id) ? body.price_id : null,
          lines,
          occurrenceId:
            Predicate.isString(body.occurrence_id) && body.occurrence_id.trim() ? body.occurrence_id.trim() : null,
          quantity: Predicate.isNumber(body.quantity) ? body.quantity : 1,
          attendees: 'attendees' in body ? body.attendees : null,
        },
        nowIso,
      )

      const { staff } = yield* loadSales(organization.id, { saleId })
      if (!staff[0]) return yield* apiError(404, 'not_found', 'The record was not found.')
      return c.json({ data: staff[0] }, created ? 201 : 200)
    }),
  ),
)

staffSalesRoutes.post(
  '/sales/:sale_id/payments',
  requirePermission('payments:create'),
  effectHandler((c) =>
    Effect.gen(function* () {
      const organization = yield* getStaffOrganization(c)
      const actor = yield* getActor(c)
      const idempotencyKey = yield* requireIdempotencyKey(c)
      const body = yield* readJsonObject(c)
      const saleId = c.req.param('sale_id')
      const nowIso = DateTime.formatIso(yield* DateTime.now)

      const { created } = yield* recordSalePayment(
        organization.id,
        saleId,
        actor.id,
        idempotencyKey,
        {
          amountMinor: body.amount_minor,
          method: body.method,
          reference: body.reference,
        },
        nowIso,
      )

      const { staff } = yield* loadSales(organization.id, { saleId })
      if (!staff[0]) return yield* apiError(404, 'not_found', 'The record was not found.')
      return c.json({ data: staff[0] }, created ? 201 : 200)
    }),
  ),
)

staffSalesRoutes.post(
  '/sales/:sale_id/refunds',
  requirePermission('purchases:refund'),
  effectHandler((c) =>
    Effect.gen(function* () {
      const organization = yield* getStaffOrganization(c)
      const actor = yield* getActor(c)
      const idempotencyKey = yield* requireIdempotencyKey(c)
      const body = yield* readJsonObject(c)
      const saleId = c.req.param('sale_id')
      const nowIso = DateTime.formatIso(yield* DateTime.now)

      const { created } = yield* recordSaleRefund(
        organization.id,
        saleId,
        actor.id,
        idempotencyKey,
        {
          paymentId: body.payment_id,
          amountMinor: body.amount_minor,
          reason: body.reason,
        },
        nowIso,
      )

      const { staff } = yield* loadSales(organization.id, { saleId })
      if (!staff[0]) return yield* apiError(404, 'not_found', 'The record was not found.')
      return c.json({ data: staff[0] }, created ? 201 : 200)
    }),
  ),
)

staffSalesRoutes.post(
  '/sales/:sale_id/fulfill',
  requirePermission('purchases:fulfill'),
  effectHandler((c) =>
    Effect.gen(function* () {
      const organization = yield* getStaffOrganization(c)
      const actor = yield* getActor(c)
      const permissions = c.get('permissions') ?? []
      const body = yield* readOptionalJsonObject(c)
      const saleId = c.req.param('sale_id')

      let lineItemIds: string[] | null = null
      if ('line_item_ids' in body) {
        if (!Array.isArray(body.line_item_ids) || body.line_item_ids.length === 0) {
          return yield* apiError(400, 'bad_request', 'line_item_ids must list at least one item.')
        }
        lineItemIds = body.line_item_ids.map((id) => String(id))
      }

      const earlyReason =
        Predicate.isString(body.early_reason) && body.early_reason.trim() ? body.early_reason.trim() : null

      const sale = yield* requireSaleById(organization.id, saleId)

      if (earlyReason && sale.paidMinor < sale.totalMinor && !permissions.includes('purchases:fulfill_unpaid')) {
        return yield* apiError(403, 'forbidden', 'This action needs the purchases:fulfill_unpaid permission.')
      }

      const nowIso = DateTime.formatIso(yield* DateTime.now)
      const { created } = yield* fulfillSaleItems(organization.id, saleId, {
        actorUserId: actor.id,
        earlyReason,
        lineItemIds,
        nowIso,
      })

      const { staff } = yield* loadSales(organization.id, { saleId })
      if (!staff[0]) return yield* apiError(404, 'not_found', 'The record was not found.')
      return c.json({ data: staff[0] }, created ? 201 : 200)
    }),
  ),
)

staffSalesRoutes.post(
  '/sales/:id/void',
  requirePermission('purchases:void'),
  effectHandler((c) =>
    Effect.gen(function* () {
      const organization = yield* getStaffOrganization(c)
      const actor = yield* getActor(c)
      const body = yield* readJsonObject(c)
      const saleId = c.req.param('id')
      const nowIso = DateTime.formatIso(yield* DateTime.now)

      yield* voidSaleRecord(
        organization.id,
        saleId,
        actor.id,
        Predicate.isString(body.reason) ? body.reason : '',
        nowIso,
      )

      const { staff } = yield* loadSales(organization.id, { saleId })
      if (!staff[0]) return yield* apiError(404, 'not_found', 'The record was not found.')
      return c.json({ data: staff[0] })
    }),
  ),
)

staffSalesRoutes.post(
  '/sales/:id/revoke',
  requirePermission('memberships:revoke'),
  effectHandler((c) =>
    Effect.gen(function* () {
      const organization = yield* getStaffOrganization(c)
      const actor = yield* getActor(c)
      const body = yield* readJsonObject(c)
      const saleId = c.req.param('id')
      const nowIso = DateTime.formatIso(yield* DateTime.now)

      yield* revokeSaleFulfillments(
        organization.id,
        saleId,
        actor.id,
        Predicate.isString(body.reason) ? body.reason : '',
        nowIso,
      )

      const { staff } = yield* loadSales(organization.id, { saleId })
      if (!staff[0]) return yield* apiError(404, 'not_found', 'The record was not found.')
      return c.json({ data: staff[0] })
    }),
  ),
)

staffSalesRoutes.post(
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

staffSalesRoutes.post(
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

staffSalesRoutes.post(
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
