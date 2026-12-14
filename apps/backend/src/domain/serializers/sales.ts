import type { Schemas } from '@flowfokus/api'
import { and, asc, desc, eq, isNull } from 'drizzle-orm'
import { Effect } from 'effect'
import { Database } from '../../db/client.ts'
import {
  type BookingRow,
  bookings,
  fulfillments,
  members,
  membershipPeriods,
  occurrences,
  payments,
  programs,
  refunds,
  type SaleLineItemRow,
  saleLineItems,
  sales,
} from '../../db/schema.ts'

export const loadSales = Effect.fn('Serializers.loadSales')(function* (
  organizationId: string,
  options: { saleId?: string; memberId?: string; limit?: number; onlyOpen?: boolean } = {},
) {
  const database = yield* Database
  const conditions = [eq(sales.organizationId, organizationId)]
  if (options.saleId) conditions.push(eq(sales.id, options.saleId))
  if (options.memberId) conditions.push(eq(sales.memberId, options.memberId))
  if (options.onlyOpen) conditions.push(isNull(sales.voidedAt))

  const saleRows = yield* database.query((db) =>
    db
      .select()
      .from(sales)
      .where(and(...conditions))
      .orderBy(desc(sales.createdAt), desc(sales.id))
      .limit(options.limit ?? 100),
  )

  if (saleRows.length === 0) {
    return { staff: [] as Schemas['Sale'][], member: [] as Schemas['MemberSale'][] }
  }

  const [
    orgMembers,
    orgLines,
    orgPayments,
    orgRefunds,
    orgFulfillments,
    orgPeriods,
    orgOccurrences,
    orgPrograms,
    orgBookings,
  ] = yield* Effect.all(
    [
      database.query((db) => db.select().from(members).where(eq(members.organizationId, organizationId))),
      database.query((db) =>
        db
          .select()
          .from(saleLineItems)
          .where(eq(saleLineItems.organizationId, organizationId))
          .orderBy(asc(saleLineItems.createdAt), asc(saleLineItems.id)),
      ),
      database.query((db) =>
        db
          .select()
          .from(payments)
          .where(eq(payments.organizationId, organizationId))
          .orderBy(asc(payments.receivedAt), asc(payments.createdAt)),
      ),
      database.query((db) =>
        db
          .select()
          .from(refunds)
          .where(eq(refunds.organizationId, organizationId))
          .orderBy(asc(refunds.refundedAt), asc(refunds.createdAt)),
      ),
      database.query((db) => db.select().from(fulfillments).where(eq(fulfillments.organizationId, organizationId))),
      database.query((db) =>
        db.select().from(membershipPeriods).where(eq(membershipPeriods.organizationId, organizationId)),
      ),
      database.query((db) => db.select().from(occurrences).where(eq(occurrences.organizationId, organizationId))),
      database.query((db) => db.select().from(programs).where(eq(programs.organizationId, organizationId))),
      database.query((db) =>
        db
          .select()
          .from(bookings)
          .where(eq(bookings.organizationId, organizationId))
          .orderBy(asc(bookings.createdAt), asc(bookings.id)),
      ),
    ],
    { concurrency: 'unbounded' },
  )

  const memberMap = new Map(orgMembers.map((m) => [m.id, m]))
  const occMap = new Map(orgOccurrences.map((o) => [o.id, o]))
  const progMap = new Map(orgPrograms.map((p) => [p.id, p]))

  const periodByFulfillment = new Map(orgPeriods.map((p) => [p.fulfillmentId, p]))
  const fulfillmentByLine = new Map(orgFulfillments.map((f) => [f.saleLineItemId, f]))

  const refundedByPayment = new Map<string, number>()
  for (const r of orgRefunds) {
    refundedByPayment.set(r.paymentId, (refundedByPayment.get(r.paymentId) ?? 0) + r.amountMinor)
  }

  const linesBySale = new Map<string, SaleLineItemRow[]>()
  for (const line of orgLines) {
    const list = linesBySale.get(line.saleId) ?? []
    list.push(line)
    linesBySale.set(line.saleId, list)
  }

  const paymentsBySale = new Map<string, (typeof payments.$inferSelect)[]>()
  for (const payment of orgPayments) {
    const list = paymentsBySale.get(payment.saleId) ?? []
    list.push(payment)
    paymentsBySale.set(payment.saleId, list)
  }

  const refundsBySale = new Map<string, (typeof refunds.$inferSelect)[]>()
  for (const refund of orgRefunds) {
    const list = refundsBySale.get(refund.saleId) ?? []
    list.push(refund)
    refundsBySale.set(refund.saleId, list)
  }

  const bookingsBySale = new Map<string, BookingRow[]>()
  for (const b of orgBookings) {
    if (!b.saleId) continue
    const list = bookingsBySale.get(b.saleId) ?? []
    list.push(b)
    bookingsBySale.set(b.saleId, list)
  }

  const staffSales: Schemas['Sale'][] = []
  const memberSales: Schemas['MemberSale'][] = []

  for (const sale of saleRows) {
    const sLines = linesBySale.get(sale.id) ?? []
    const sPayments = paymentsBySale.get(sale.id) ?? []
    const sRefunds = refundsBySale.get(sale.id) ?? []
    const sBookings = bookingsBySale.get(sale.id) ?? []
    const buyer = memberMap.get(sale.memberId)

    const serializeFulfillment = (lineId: string): Schemas['Fulfillment'] | null => {
      const f = fulfillmentByLine.get(lineId)
      if (!f) return null
      const period = periodByFulfillment.get(f.id)
      return {
        id: f.id,
        sale_line_item_id: f.saleLineItemId,
        membership_id: f.membershipId,
        membership_period: period
          ? {
              id: period.id,
              membership_id: period.membershipId,
              sale_id: sale.id,
              fulfillment_id: period.fulfillmentId,
              starts_at: period.startsAt,
              ends_at: period.endsAt,
              revoked_at: period.revokedAt,
            }
          : null,
        fulfilled_at: f.fulfilledAt,
        early: f.unpaidMinor > 0,
        early_reason: f.earlyReason,
        unpaid_minor: f.unpaidMinor,
        revoked_at: f.revokedAt,
        revoke_reason: f.revokeReason,
      }
    }

    const serializedLines: Schemas['SaleLineItem'][] = sLines.map((line) => ({
      id: line.id,
      price_id: line.priceId,
      product_id: line.productId,
      product_name: line.productName,
      variant_name: line.variantName,
      price_label: line.priceLabel,
      quantity: line.quantity,
      unit_amount_minor: line.unitAmountMinor,
      total_minor: line.totalMinor,
      currency: line.currency,
      fulfillment: serializeFulfillment(line.id),
      terms: line.terms,
    }))

    const firstLine = serializedLines[0]
    if (!firstLine) continue

    const balanceMinor = sale.totalMinor - sale.paidMinor
    const paymentStatus: Schemas['PaymentStatus'] =
      sale.voidedAt !== null
        ? 'void'
        : balanceMinor === 0
          ? 'paid'
          : sale.paidMinor > 0
            ? 'partially_paid'
            : 'unpaid'
    const fulfilled = serializedLines.length > 0 && serializedLines.every((l) => l.fulfillment !== null)
    const occ = sale.occurrenceId ? occMap.get(sale.occurrenceId) : undefined
    const prog = occ ? progMap.get(occ.programId) : undefined
    const serializedAttendees: Schemas['SaleAttendee'][] = sale.attendees.map((entry) => {
      if (entry.member_id) {
        const m = memberMap.get(entry.member_id)
        return {
          member_id: entry.member_id,
          name: m?.name ?? '',
          guest: false,
        }
      }
      return {
        member_id: null,
        name: entry.guest_name ?? '',
        guest: true,
      }
    })

    staffSales.push({
      id: sale.id,
      number: sale.number,
      member: buyer
        ? { id: buyer.id, name: buyer.name, email: buyer.email }
        : { id: sale.memberId, name: '', email: '' },
      location_id: sale.locationId,
      channel: sale.channel,
      occurrence:
        occ && prog
          ? {
              id: occ.id,
              program_id: occ.programId,
              program_name: prog.name,
              starts_at: occ.startsAt,
              ends_at: occ.endsAt,
            }
          : null,
      booking_id: sBookings[0]?.id ?? null,
      booking_ids: sBookings.map((b) => b.id),
      attendees: serializedAttendees,
      currency: sale.currency,
      total_minor: sale.totalMinor,
      paid_minor: sale.paidMinor,
      balance_minor: balanceMinor,
      payment_status: paymentStatus,
      fulfilled,
      renewal: sale.renewsLineItemId !== null,
      refunded_minor: sale.refundedMinor,
      voided_at: sale.voidedAt,
      void_reason: sale.voidReason,
      refunds: sRefunds.map((r) => ({
        id: r.id,
        payment_id: r.paymentId,
        amount_minor: r.amountMinor,
        currency: r.currency,
        reason: r.reason,
        refunded_at: r.refundedAt,
      })),
      purchased_at: sale.purchasedAt,
      line_item: firstLine,
      line_items: serializedLines,
      payments: sPayments.map((p) => ({
        id: p.id,
        amount_minor: p.amountMinor,
        currency: p.currency,
        method: p.paymentMethod,
        provider: p.provider,
        reference: p.reference,
        received_at: p.receivedAt,
        refunded_minor: refundedByPayment.get(p.id) ?? 0,
      })),
      fulfillment: firstLine.fulfillment,
    })

    const memberProductName =
      serializedLines.length === 1
        ? firstLine.product_name
        : serializedLines
            .map((l) => [l.product_name, l.variant_name].filter(Boolean).join(' · '))
            .join(', ')

    memberSales.push({
      id: sale.id,
      number: sale.number,
      product_name: memberProductName,
      variant_name: serializedLines.length === 1 ? firstLine.variant_name : null,
      price_label: firstLine.price_label,
      currency: sale.currency,
      channel: sale.channel,
      total_minor: sale.totalMinor,
      paid_minor: sale.paidMinor,
      balance_minor: balanceMinor,
      refunded_minor: sale.refundedMinor,
      fulfilled,
      purchased_at: sale.purchasedAt,
    })
  }

  return { staff: staffSales, member: memberSales }
})
