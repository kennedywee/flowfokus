import { and, eq, sql } from 'drizzle-orm'
import { Effect, Predicate } from 'effect'
import { Database, transact } from '../../db/client.ts'
import { payments, refunds, sales } from '../../db/schema.ts'
import type { OrganizationRow } from '../../../directory/schema.ts'
import { apiError } from '../../../http/errors.ts'
import { assertSameFingerprint, requestFingerprint } from '../../../http/idempotency.ts'
import { byStaff, recordEvents } from '../events/index.ts'
import { reportEvent } from '../objects/events.ts'
import { requireSaleById } from '../queries.ts'

export const recordSalePayment = Effect.fn('Sales.recordSalePayment')(function* (
  organization: Pick<OrganizationRow, 'id' | 'timezone'>,
  saleId: string,
  actorUserId: string,
  idempotencyKey: string,
  input: { amountMinor: unknown; method: unknown; reference?: unknown },
  nowIso: string,
) {
  const { id: organizationId } = organization
  const database = yield* Database
  const sale = yield* requireSaleById(organizationId, saleId)

  const reference = Predicate.isString(input.reference) && input.reference.trim() ? input.reference.trim() : null
  const fp = requestFingerprint({
    sale_id: sale.id,
    amount_minor: input.amountMinor,
    method: input.method,
    reference,
  })

  const existing = yield* database.query((db) =>
    db
      .select()
      .from(payments)
      .where(and(eq(payments.organizationId, organizationId), eq(payments.idempotencyKey, idempotencyKey)))
      .limit(1),
  )
  if (existing[0]) {
    yield* assertSameFingerprint(existing[0].requestFingerprint, fp)
    return { created: false }
  }

  if (sale.voidedAt !== null) {
    return yield* apiError(422, 'sale_voided', 'This sale is void. Record a new sale instead.')
  }

  const errors: Record<string, string[]> = {}
  const amount = input.amountMinor
  const method = input.method
  if (!Predicate.isNumber(amount) || !Number.isInteger(amount) || amount <= 0) {
    errors.amount_minor = ['must be greater than 0']
  }
  if (method !== 'cash' && method !== 'bank_transfer') {
    errors.method = ['must be cash or bank_transfer']
  }
  if (Object.keys(errors).length > 0) {
    return yield* apiError(422, 'validation_failed', 'Payment is invalid.', errors)
  }

  const validAmount = amount as number
  const validMethod = method as 'cash' | 'bank_transfer'
  const balance = sale.totalMinor - sale.paidMinor
  if (validAmount > balance) {
    return yield* apiError(422, 'overpayment', `Payment of ${validAmount} exceeds the balance of ${balance}.`)
  }

  const paymentId = crypto.randomUUID()
  yield* database.batch((db) => [
    db.insert(payments).values({
      id: paymentId,
      organizationId,
      saleId: sale.id,
      recordedByUserId: actorUserId,
      amountMinor: validAmount,
      currency: sale.currency,
      paymentMethod: validMethod,
      reference,
      receivedAt: nowIso,
      idempotencyKey,
      requestFingerprint: fp,
      createdAt: nowIso,
      updatedAt: nowIso,
    }),
    db
      .update(sales)
      .set({ paidMinor: sql`${sales.paidMinor} + ${validAmount}`, updatedAt: nowIso })
      .where(eq(sales.id, sale.id)),
  ])

  const save = { actor: byStaff(actorUserId), nowIso }
  const payload = {
    sale_id: sale.id,
    member_id: sale.memberId,
    amount_minor: validAmount,
    currency: sale.currency,
    payment_method: validMethod,
  }
  yield* recordEvents(organizationId, [{ type: 'payment.created', subjectId: paymentId, payload }], save)
  if (validAmount === balance) yield* reportEvent(organization, { kind: 'sale.paid', saleId: sale.id }, save)
  return { created: true }
}, transact)

export const recordSaleRefund = Effect.fn('Sales.recordSaleRefund')(function* (
  organizationId: string,
  saleId: string,
  actorUserId: string,
  idempotencyKey: string,
  input: { paymentId: unknown; amountMinor: unknown; reason: unknown },
  nowIso: string,
) {
  const database = yield* Database
  const sale = yield* requireSaleById(organizationId, saleId)

  const fp = requestFingerprint({
    sale_id: sale.id,
    payment_id: input.paymentId,
    amount_minor: input.amountMinor,
    reason: input.reason,
  })
  const existing = yield* database.query((db) =>
    db
      .select()
      .from(refunds)
      .where(and(eq(refunds.organizationId, organizationId), eq(refunds.idempotencyKey, idempotencyKey)))
      .limit(1),
  )
  if (existing[0]) {
    yield* assertSameFingerprint(existing[0].requestFingerprint, fp)
    return { created: false }
  }

  if (sale.voidedAt !== null) {
    return yield* apiError(422, 'sale_voided', 'This sale is void. Record a new sale instead.')
  }

  const paymentId = Predicate.isString(input.paymentId) ? input.paymentId : ''
  const amount = input.amountMinor
  const reason = Predicate.isString(input.reason) ? input.reason.trim() : ''
  const errors: Record<string, string[]> = {}
  if (!Predicate.isNumber(amount) || !Number.isInteger(amount) || amount <= 0) {
    errors.amount_minor = ['must be greater than 0']
  }
  if (!reason) errors.reason = ["can't be blank"]

  const paymentRows = paymentId
    ? yield* database.query((db) =>
        db
          .select()
          .from(payments)
          .where(
            and(eq(payments.organizationId, organizationId), eq(payments.saleId, sale.id), eq(payments.id, paymentId)),
          )
          .limit(1),
      )
    : []
  const payment = paymentRows[0]
  if (!payment) errors.payment_id = ['was not found']

  if (Object.keys(errors).length > 0) {
    return yield* apiError(422, 'validation_failed', 'Refund is invalid.', errors)
  }

  const validPayment = payment!
  const validAmount = amount as number
  const existingRefunds = yield* database.query((db) =>
    db
      .select({ amountMinor: refunds.amountMinor })
      .from(refunds)
      .where(and(eq(refunds.organizationId, organizationId), eq(refunds.paymentId, validPayment.id))),
  )
  const refundedSoFar = existingRefunds.reduce((sum, r) => sum + r.amountMinor, 0)
  const refundable = validPayment.amountMinor - refundedSoFar
  if (validAmount > refundable) {
    return yield* apiError(
      422,
      'refund_exceeds_payment',
      `Refund of ${validAmount} exceeds the refundable amount of ${refundable}.`,
    )
  }

  const refundId = crypto.randomUUID()
  yield* database.batch((db) => [
    db.insert(refunds).values({
      id: refundId,
      organizationId,
      saleId: sale.id,
      paymentId: validPayment.id,
      recordedByUserId: actorUserId,
      amountMinor: validAmount,
      currency: sale.currency,
      reason,
      refundedAt: nowIso,
      idempotencyKey,
      requestFingerprint: fp,
      createdAt: nowIso,
      updatedAt: nowIso,
    }),
    db
      .update(sales)
      .set({ refundedMinor: sql`${sales.refundedMinor} + ${validAmount}`, updatedAt: nowIso })
      .where(eq(sales.id, sale.id)),
  ])

  const save = { actor: byStaff(actorUserId), nowIso }
  const refund = {
    sale_id: sale.id,
    payment_id: validPayment.id,
    member_id: sale.memberId,
    amount_minor: validAmount,
    currency: sale.currency,
  }
  yield* recordEvents(organizationId, [{ type: 'refund.created', subjectId: refundId, payload: refund }], save)
  const refundedMinor = sale.refundedMinor + validAmount
  if (refundedMinor === sale.totalMinor) {
    const whole = { member_id: sale.memberId, refunded_minor: refundedMinor, currency: sale.currency }
    yield* recordEvents(organizationId, [{ type: 'sale.refunded', subjectId: sale.id, payload: whole }], save)
  }

  return { created: true }
}, transact)
