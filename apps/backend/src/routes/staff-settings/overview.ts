import type { Schemas } from '@flowfokus/api'
import { and, asc, eq, gte, isNull, lte } from 'drizzle-orm'
import { DateTime, Effect } from 'effect'
import { Hono } from 'hono'
import { Database } from '../../db/client.ts'
import { fulfillments, locations, members, membershipPeriods, payments, products, saleLineItems, sales } from '../../db/schema.ts'
import type { AppContext } from '../../env.ts'
import { getStaffOrganization, requireStaff } from '../../http/auth.ts'
import { effectHandler } from '../../http/runtime.ts'
import { dayRangeInTimeZone } from '../../http/time.ts'

export const staffOverviewRoutes = new Hono<AppContext>()

staffOverviewRoutes.get(
  '/overview',
  requireStaff,
  effectHandler((c) =>
    Effect.gen(function* () {
      const database = yield* Database
      const organization = yield* getStaffOrganization(c)
      const permissions = c.get('permissions') ?? []
      const now = yield* DateTime.now
      const nowIso = DateTime.formatIso(now)
      const { from } = dayRangeInTimeZone(now, organization.timezone, 1)
      const todayStartIso = DateTime.formatIso(from)
      const endingUntilIso = DateTime.formatIso(DateTime.add(now, { days: 7 }))
      const showMoney = permissions.includes('purchases:read')

      const [
        orgMembers,
        orgLocations,
        orgProducts,
        orgSales,
        orgPeriods,
        orgFulfilledLines,
        todayPayments,
      ] = yield* Effect.all(
        [
          database.query((db) => db.select().from(members).where(eq(members.organizationId, organization.id))),
          database.query((db) =>
            db.select({ id: locations.id }).from(locations).where(eq(locations.organizationId, organization.id)).limit(1),
          ),
          database.query((db) =>
            db.select({ id: products.id }).from(products).where(eq(products.organizationId, organization.id)).limit(1),
          ),
          database.query((db) =>
            db
              .select()
              .from(sales)
              .where(and(eq(sales.organizationId, organization.id), isNull(sales.voidedAt)))
              .orderBy(asc(sales.purchasedAt), asc(sales.id)),
          ),
          database.query((db) =>
            db
              .select()
              .from(membershipPeriods)
              .where(and(eq(membershipPeriods.organizationId, organization.id), isNull(membershipPeriods.revokedAt))),
          ),
          database.query((db) =>
            db
              .select({ saleId: saleLineItems.saleId })
              .from(saleLineItems)
              .innerJoin(
                fulfillments,
                and(eq(fulfillments.saleLineItemId, saleLineItems.id), eq(fulfillments.organizationId, organization.id)),
              )
              .where(eq(saleLineItems.organizationId, organization.id)),
          ),
          showMoney
            ? database.query((db) =>
                db
                  .select()
                  .from(payments)
                  .where(
                    and(
                      eq(payments.organizationId, organization.id),
                      gte(payments.receivedAt, todayStartIso),
                      lte(payments.receivedAt, nowIso),
                    ),
                  ),
              )
            : Effect.succeed([]),
        ],
        { concurrency: 'unbounded' },
      )

      const activeMembershipIds = new Set(
        orgPeriods.filter((p) => p.startsAt <= nowIso && p.endsAt > nowIso).map((p) => p.membershipId),
      )

      const maxEndByMembership = new Map<string, string>()
      for (const period of orgPeriods) {
        const prev = maxEndByMembership.get(period.membershipId)
        if (!prev || period.endsAt > prev) maxEndByMembership.set(period.membershipId, period.endsAt)
      }
      let membershipsEndingCount = 0
      for (const endIso of maxEndByMembership.values()) {
        if (endIso > nowIso && endIso <= endingUntilIso) membershipsEndingCount += 1
      }

      const fulfilledSaleIds = new Set(orgFulfilledLines.map((row) => row.saleId))
      const unpaidSales = orgSales.filter((sale) => sale.paidMinor < sale.totalMinor)
      const awaitingFulfillment = orgSales.filter(
        (sale) => sale.paidMinor === sale.totalMinor && !fulfilledSaleIds.has(sale.id),
      )
      const newMembersToday = orgMembers.filter((m) => m.createdAt >= todayStartIso && m.createdAt <= nowIso).length

      const memberNameMap = new Map(orgMembers.map((m) => [m.id, m.name]))
      const overview: Schemas['StaffOverview'] = {
        currency: organization.currency,
        member_count: orgMembers.length,
        active_membership_count: activeMembershipIds.size,
        memberships_ending_count: membershipsEndingCount,
        new_members_today: newMembersToday,
        unpaid_sale_count: unpaidSales.length,
        awaiting_fulfillment_count: awaitingFulfillment.length,
        setup: {
          location: orgLocations.length > 0,
          product: orgProducts.length > 0,
          member: orgMembers.length > 0,
          sale: orgSales.length > 0,
        },
      }

      if (showMoney) {
        const salesToday = orgSales.filter((sale) => sale.purchasedAt >= todayStartIso && sale.purchasedAt <= nowIso)
        const byMethod = new Map<Schemas['PaymentMethod'], number>([
          ['cash', 0],
          ['bank_transfer', 0],
          ['online', 0],
        ])
        let collectedToday = 0
        for (const payment of todayPayments) {
          collectedToday += payment.amountMinor
          const method = payment.paymentMethod
          byMethod.set(method, (byMethod.get(method) ?? 0) + payment.amountMinor)
        }

        const oldestUnpaid = unpaidSales[0]
        overview.money = {
          sales_today: {
            count: salesToday.length,
            total_minor: salesToday.reduce((sum, s) => sum + s.totalMinor, 0),
          },
          collected_today_minor: collectedToday,
          payments_today: (['cash', 'bank_transfer', 'online'] as const).map((method) => ({
            method,
            amount_minor: byMethod.get(method) ?? 0,
          })),
          due: {
            total_minor: unpaidSales.reduce((sum, s) => sum + (s.totalMinor - s.paidMinor), 0),
            oldest_sale: oldestUnpaid
              ? { id: oldestUnpaid.id, purchased_at: oldestUnpaid.purchasedAt }
              : null,
          },
          awaiting_fulfillment: awaitingFulfillment.slice(0, 3).map((sale) => ({
            sale_id: sale.id,
            member_name: memberNameMap.get(sale.memberId) ?? '',
          })),
        }
      }

      return c.json({ data: overview })
    }),
  ),
)
