import { and, eq, sql } from 'drizzle-orm'
import { Effect, Predicate } from 'effect'
import { Database, mapGuardError } from '../../db/client.ts'
import { payments, refunds, sales } from '../../db/schema.ts'
import { apiError } from '../../http/errors.ts'
import { assertSameFingerprint, replayOnKeyCollision, requestFingerprint } from '../../http/idempotency.ts'
import { requireSaleById } from '../queries.ts'

export const recordSalePayment = Effect.fn('Sales.recordSalePayment')(function* (
  organizationId: string,
  saleId: string,
  actorUserId: string,
  idempotencyKey: string,
  input: { amountMinor: unknown; method: unknown; reference?: unknown },
  nowIso: string,
) {
  const database = yield* Database
  const sale = yield* requireSaleById(organizationId, saleId)

  const reference = Predicate.isString(input.reference) && input.reference.trim() ? input.reference.trim() : null
  const fp = yield* requestFingerprint({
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

  yield* database.batch((db) => [
    db.insert(payments).values({
      id: crypto.randomUUID(),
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
  ]).pipe(mapGuardError('sale_voided', () => apiError(422, 'sale_voided', 'This sale is void. Record a new sale instead.')))

  return { created: true }
}, replayOnKeyCollision)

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

  const fp = yield* requestFingerprint({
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

  yield* database.batch((db) => [
    db.insert(refunds).values({
      id: crypto.randomUUID(),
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
  ]).pipe(
    mapGuardError('refund_exceeds_payment', () =>
      apiError(422, 'refund_exceeds_payment', 'The refund exceeds the refundable amount of this payment.'),
    ),
  )

  return { created: true }
}, replayOnKeyCollision)
