import { and, eq } from 'drizzle-orm'
import { Hono } from 'hono'
import { bookings, sales } from '../db/schema.ts'
import type { AppContext } from '../env.ts'
import { getActor, getStaffOrganization, requirePermission, requireStaff } from '../http/auth.ts'
import { ApiError } from '../http/errors.ts'
import { readJsonObject, readOptionalJsonObject, requireIdempotencyKey } from '../http/idempotency.ts'
import {
  attendBookingRecord,
  bookMemberWithEntitlement,
  cancelBookingRecord,
  loadMemberById,
  loadOccurrenceRoster,
} from '../domain/bookings.ts'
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

staffSalesRoutes.get('/sales', requirePermission('purchases:read'), async (c) => {
  const organization = getStaffOrganization(c)
  const memberId = c.req.query('member_id')?.trim() || undefined
  const { staff } = await loadSales(c.get('db'), organization.id, { memberId, limit: 100 })
  return c.json({ data: staff })
})

staffSalesRoutes.get('/sales/:id', requirePermission('purchases:read'), async (c) => {
  const organization = getStaffOrganization(c)
  const { staff } = await loadSales(c.get('db'), organization.id, { saleId: c.req.param('id') })
  if (!staff[0]) throw new ApiError(404, 'not_found', 'The record was not found.')
  return c.json({ data: staff[0] })
})

staffSalesRoutes.post('/sales', requirePermission('purchases:create'), async (c) => {
  const db = c.get('db')
  const organization = getStaffOrganization(c)
  const actor = getActor(c)
  const idempotencyKey = requireIdempotencyKey(c)
  const body = await readJsonObject(c)

  let lines: { price_id: string; quantity?: number }[] | null = null
  if ('lines' in body) {
    if (!Array.isArray(body.lines)) {
      throw new ApiError(422, 'validation_failed', 'Sale is invalid.', { lines: ['must be a list'] })
    }
    lines = body.lines
      .filter((item): item is Record<string, unknown> => typeof item === 'object' && item !== null)
      .map((item) => ({
        price_id: typeof item.price_id === 'string' ? item.price_id : '',
        quantity: typeof item.quantity === 'number' ? item.quantity : 1,
      }))
  }

  const { saleId, created } = await recordDeskSale(
    db,
    organization,
    actor.id,
    idempotencyKey,
    {
      memberId: typeof body.member_id === 'string' ? body.member_id : '',
      locationId: typeof body.location_id === 'string' ? body.location_id : '',
      priceId: typeof body.price_id === 'string' ? body.price_id : null,
      lines,
      occurrenceId: typeof body.occurrence_id === 'string' && body.occurrence_id.trim() ? body.occurrence_id.trim() : null,
      quantity: typeof body.quantity === 'number' ? body.quantity : 1,
      attendees: 'attendees' in body ? body.attendees : null,
    },
    c.get('now').toISOString(),
  )

  const { staff } = await loadSales(db, organization.id, { saleId })
  if (!staff[0]) throw new ApiError(404, 'not_found', 'The record was not found.')
  return c.json({ data: staff[0] }, created ? 201 : 200)
})

staffSalesRoutes.post('/sales/:sale_id/payments', requirePermission('payments:create'), async (c) => {
  const db = c.get('db')
  const organization = getStaffOrganization(c)
  const actor = getActor(c)
  const idempotencyKey = requireIdempotencyKey(c)
  const body = await readJsonObject(c)
  const saleId = c.req.param('sale_id')

  const { created } = await recordSalePayment(
    db,
    organization.id,
    saleId,
    actor.id,
    idempotencyKey,
    {
      amountMinor: body.amount_minor,
      method: body.method,
      reference: body.reference,
    },
    c.get('now').toISOString(),
  )

  const { staff } = await loadSales(db, organization.id, { saleId })
  if (!staff[0]) throw new ApiError(404, 'not_found', 'The record was not found.')
  return c.json({ data: staff[0] }, created ? 201 : 200)
})

staffSalesRoutes.post('/sales/:sale_id/refunds', requirePermission('purchases:refund'), async (c) => {
  const db = c.get('db')
  const organization = getStaffOrganization(c)
  const actor = getActor(c)
  const idempotencyKey = requireIdempotencyKey(c)
  const body = await readJsonObject(c)
  const saleId = c.req.param('sale_id')

  const { created } = await recordSaleRefund(
    db,
    organization.id,
    saleId,
    actor.id,
    idempotencyKey,
    {
      paymentId: body.payment_id,
      amountMinor: body.amount_minor,
      reason: body.reason,
    },
    c.get('now').toISOString(),
  )

  const { staff } = await loadSales(db, organization.id, { saleId })
  if (!staff[0]) throw new ApiError(404, 'not_found', 'The record was not found.')
  return c.json({ data: staff[0] }, created ? 201 : 200)
})

staffSalesRoutes.post('/sales/:sale_id/fulfill', requirePermission('purchases:fulfill'), async (c) => {
  const db = c.get('db')
  const organization = getStaffOrganization(c)
  const actor = getActor(c)
  const permissions = c.get('permissions') ?? []
  const body = await readOptionalJsonObject(c)
  const saleId = c.req.param('sale_id')

  let lineItemIds: string[] | null = null
  if ('line_item_ids' in body) {
    if (!Array.isArray(body.line_item_ids) || body.line_item_ids.length === 0) {
      throw new ApiError(400, 'bad_request', 'line_item_ids must list at least one item.')
    }
    lineItemIds = body.line_item_ids.map((id) => String(id))
  }

  const earlyReason =
    typeof body.early_reason === 'string' && body.early_reason.trim() ? body.early_reason.trim() : null

  const saleRows = await db
    .select()
    .from(sales)
    .where(and(eq(sales.organizationId, organization.id), eq(sales.id, saleId)))
    .limit(1)
  const sale = saleRows[0]
  if (!sale) throw new ApiError(404, 'not_found', 'The record was not found.')

  if (earlyReason && sale.paidMinor < sale.totalMinor && !permissions.includes('purchases:fulfill_unpaid')) {
    throw new ApiError(403, 'forbidden', 'This action needs the purchases:fulfill_unpaid permission.')
  }

  const { created } = await fulfillSaleItems(db, organization.id, saleId, {
    actorUserId: actor.id,
    earlyReason,
    lineItemIds,
    nowIso: c.get('now').toISOString(),
  })

  const { staff } = await loadSales(db, organization.id, { saleId })
  if (!staff[0]) throw new ApiError(404, 'not_found', 'The record was not found.')
  return c.json({ data: staff[0] }, created ? 201 : 200)
})

staffSalesRoutes.post('/sales/:id/void', requirePermission('purchases:void'), async (c) => {
  const db = c.get('db')
  const organization = getStaffOrganization(c)
  const actor = getActor(c)
  const body = await readJsonObject(c)
  const saleId = c.req.param('id')

  await voidSaleRecord(
    db,
    organization.id,
    saleId,
    actor.id,
    typeof body.reason === 'string' ? body.reason : '',
    c.get('now').toISOString(),
  )

  const { staff } = await loadSales(db, organization.id, { saleId })
  if (!staff[0]) throw new ApiError(404, 'not_found', 'The record was not found.')
  return c.json({ data: staff[0] })
})

staffSalesRoutes.post('/sales/:id/revoke', requirePermission('memberships:revoke'), async (c) => {
  const db = c.get('db')
  const organization = getStaffOrganization(c)
  const actor = getActor(c)
  const body = await readJsonObject(c)
  const saleId = c.req.param('id')

  await revokeSaleFulfillments(
    db,
    organization.id,
    saleId,
    actor.id,
    typeof body.reason === 'string' ? body.reason : '',
    c.get('now').toISOString(),
  )

  const { staff } = await loadSales(db, organization.id, { saleId })
  if (!staff[0]) throw new ApiError(404, 'not_found', 'The record was not found.')
  return c.json({ data: staff[0] })
})

staffSalesRoutes.post('/bookings', requirePermission('bookings:create'), async (c) => {
  const db = c.get('db')
  const organization = getStaffOrganization(c)
  const actor = getActor(c)
  const body = await readJsonObject(c)
  const memberId = typeof body.member_id === 'string' ? body.member_id : ''
  const occurrenceId = typeof body.occurrence_id === 'string' ? body.occurrence_id : ''
  const entitlementId = typeof body.entitlement_id === 'string' ? body.entitlement_id : ''

  if (!memberId || !occurrenceId || !entitlementId) {
    throw new ApiError(400, 'bad_request', 'member_id, occurrence_id, and entitlement_id are required.')
  }

  const member = await loadMemberById(db, organization.id, memberId)
  const nowIso = c.get('now').toISOString()
  const { created } = await bookMemberWithEntitlement(
    db,
    organization,
    member,
    occurrenceId,
    entitlementId,
    actor.id,
    nowIso,
  )

  const roster = await loadOccurrenceRoster(db, organization.id, occurrenceId, nowIso)
  return c.json({ data: roster }, created ? 201 : 200)
})

staffSalesRoutes.post('/bookings/:id/cancel', requirePermission('bookings:manage'), async (c) => {
  const db = c.get('db')
  const organization = getStaffOrganization(c)
  const actor = getActor(c)
  const body = await readJsonObject(c)
  const bookingId = c.req.param('id')

  const rows = await db
    .select()
    .from(bookings)
    .where(and(eq(bookings.organizationId, organization.id), eq(bookings.id, bookingId)))
    .limit(1)
  const booking = rows[0]
  if (!booking) throw new ApiError(404, 'not_found', 'The record was not found.')

  const nowIso = c.get('now').toISOString()
  await cancelBookingRecord(db, organization.id, booking, {
    actorUserId: actor.id,
    reason: typeof body.reason === 'string' ? body.reason : '',
    nowIso,
    returnUse: body.return_use !== false,
    byMember: false,
    force: false,
  })

  const roster = await loadOccurrenceRoster(db, organization.id, booking.occurrenceId, nowIso)
  return c.json({ data: roster })
})

staffSalesRoutes.post('/bookings/:id/attend', requirePermission('bookings:manage'), async (c) => {
  const db = c.get('db')
  const organization = getStaffOrganization(c)
  const actor = getActor(c)
  const bookingId = c.req.param('id')

  const rows = await db
    .select()
    .from(bookings)
    .where(and(eq(bookings.organizationId, organization.id), eq(bookings.id, bookingId)))
    .limit(1)
  const booking = rows[0]
  if (!booking) throw new ApiError(404, 'not_found', 'The record was not found.')

  const nowIso = c.get('now').toISOString()
  await attendBookingRecord(db, organization.id, booking, actor.id, nowIso)
  const roster = await loadOccurrenceRoster(db, organization.id, booking.occurrenceId, nowIso)
  return c.json({ data: roster })
})
