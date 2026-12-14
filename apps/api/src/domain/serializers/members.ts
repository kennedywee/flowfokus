import type { Schemas } from '@flowfokus/api'
import { and, asc, desc, eq, gt, isNotNull, isNull, or } from 'drizzle-orm'
import { Effect } from 'effect'
import { Database } from '../../db/client.ts'
import {
  bookings,
  entitlements,
  fulfillments,
  membershipPeriods,
  memberships,
  saleLineItems,
  users,
} from '../../db/schema.ts'
import type { MemberRow } from '../../env.ts'
import { serializeBookings, serializeEntitlement } from './bookings.ts'
import { loadSales } from './sales.ts'

export const loadMemberDetail = Effect.fn('Serializers.loadMemberDetail')(function* (
  organizationId: string,
  member: MemberRow,
  nowIso: string,
) {
  const database = yield* Database
  const memberUserId = member.userId
  const [linkedUserRows, membershipRows, memberEntitlements, memberBookingRows, salesData] = yield* Effect.all(
    [
      memberUserId
        ? database.query((db) => db.select().from(users).where(eq(users.id, memberUserId)).limit(1))
        : Effect.succeed([]),
      database.query((db) =>
        db
          .select()
          .from(memberships)
          .where(and(eq(memberships.organizationId, organizationId), eq(memberships.memberId, member.id)))
          .limit(1),
      ),
      database.query((db) =>
        db
          .select()
          .from(entitlements)
          .where(
            and(
              eq(entitlements.organizationId, organizationId),
              eq(entitlements.memberId, member.id),
              isNull(entitlements.revokedAt),
              gt(entitlements.endsAt, nowIso),
            ),
          )
          .orderBy(asc(entitlements.startsAt), asc(entitlements.createdAt)),
      ),
      database.query((db) =>
        db
          .select()
          .from(bookings)
          .where(
            and(
              eq(bookings.organizationId, organizationId),
              isNotNull(bookings.confirmedAt),
              or(eq(bookings.memberId, member.id), eq(bookings.holderMemberId, member.id)),
            ),
          )
          .orderBy(desc(bookings.createdAt)),
      ),
      loadSales(organizationId, { memberId: member.id, limit: 20, onlyOpen: true }),
    ],
    { concurrency: 'unbounded' },
  )

  const membership = membershipRows[0]
  let serializedMembership: Schemas['Membership'] | null = null
  let currentPeriod: Schemas['MembershipPeriod'] | null = null
  let renewal: Schemas['RenewalTerms'] | null = null

  if (membership) {
    const periodRows = yield* database.query((db) =>
      db
        .select({
          period: membershipPeriods,
          lineItem: saleLineItems,
        })
        .from(membershipPeriods)
        .innerJoin(
          fulfillments,
          and(eq(fulfillments.id, membershipPeriods.fulfillmentId), eq(fulfillments.organizationId, organizationId)),
        )
        .innerJoin(
          saleLineItems,
          and(eq(saleLineItems.id, fulfillments.saleLineItemId), eq(saleLineItems.organizationId, organizationId)),
        )
        .where(and(eq(membershipPeriods.organizationId, organizationId), eq(membershipPeriods.membershipId, membership.id)))
        .orderBy(asc(membershipPeriods.startsAt)),
    )

    const periods: Schemas['MembershipPeriod'][] = periodRows.map(({ period, lineItem }) => ({
      id: period.id,
      membership_id: period.membershipId,
      sale_id: lineItem.saleId,
      fulfillment_id: period.fulfillmentId,
      starts_at: period.startsAt,
      ends_at: period.endsAt,
      revoked_at: period.revokedAt,
    }))

    serializedMembership = {
      id: membership.id,
      created_at: membership.createdAt,
      periods,
    }

    currentPeriod =
      periods.find((p) => p.revoked_at === null && p.starts_at <= nowIso && p.ends_at > nowIso) ?? null

    const livePeriods = periodRows
      .filter(({ period }) => period.revokedAt === null)
      .sort((a, b) => (a.period.endsAt > b.period.endsAt ? -1 : a.period.endsAt < b.period.endsAt ? 1 : 0))
    const latest = livePeriods[0]
    if (latest) {
      const terms = latest.lineItem.terms
      const nextStart = latest.period.endsAt > nowIso ? latest.period.endsAt : nowIso
      renewal = {
        product_name: latest.lineItem.productName,
        variant_name: latest.lineItem.variantName,
        price_label: latest.lineItem.priceLabel,
        amount_minor: latest.lineItem.totalMinor,
        currency: latest.lineItem.currency,
        duration_days: terms.duration_days ?? 30,
        starts_at: nextStart,
      }
    }
  }

  const serializedBookings = yield* serializeBookings(organizationId, memberBookingRows, nowIso)
  const serializedEntitlements = memberEntitlements.map((row) => serializeEntitlement(row, nowIso))

  const detail: Schemas['MemberDetail'] = {
    id: member.id,
    name: member.name,
    email: member.email,
    created_at: member.createdAt,
    linked_email: linkedUserRows[0]?.email ?? null,
    membership: serializedMembership,
    current_period: currentPeriod,
    renewal,
    entitlements: serializedEntitlements,
    bookings: serializedBookings.staff,
  }

  const account: Schemas['MemberAccount'] = {
    id: member.id,
    name: member.name,
    email: member.email,
    created_at: member.createdAt,
    membership: serializedMembership,
    current_period: currentPeriod,
    entitlements: serializedEntitlements,
    sales: salesData.member,
    bookings: serializedBookings.member,
  }

  return { detail, account }
})
