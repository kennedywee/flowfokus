import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm'
import { Effect } from 'effect'
import { Database } from '../../db/client.ts'
import { fulfillments, members, membershipPeriods, memberships, saleLineItems, sales } from '../../db/schema.ts'
import { amounts, dayOf, MAX_ROWS, only, type RecordFilter, type RecordReader, type Row } from './reader.ts'

const loadPeriods = Effect.fnUntraced(function* (organizationId: string, memberIds: readonly string[] | undefined) {
  const database = yield* Database
  const rows = yield* database.query((db) =>
    db
      .select({
        memberId: memberships.memberId,
        startsAt: membershipPeriods.startsAt,
        endsAt: membershipPeriods.endsAt,
        product: saleLineItems.productName,
        variant: saleLineItems.variantName,
      })
      .from(membershipPeriods)
      .innerJoin(memberships, and(eq(memberships.id, membershipPeriods.membershipId), eq(memberships.organizationId, organizationId)))
      .innerJoin(fulfillments, and(eq(fulfillments.id, membershipPeriods.fulfillmentId), eq(fulfillments.organizationId, organizationId)))
      .innerJoin(saleLineItems, and(eq(saleLineItems.id, fulfillments.saleLineItemId), eq(saleLineItems.organizationId, organizationId)))
      .where(
        and(
          eq(membershipPeriods.organizationId, organizationId),
          isNull(membershipPeriods.revokedAt),
          memberIds && inArray(memberships.memberId, [...memberIds]),
        ),
      )
      .orderBy(asc(membershipPeriods.startsAt)),
  )
  const periods = new Map<string, Period[]>()
  for (const { memberId, ...period } of rows) periods.set(memberId, [...(periods.get(memberId) ?? []), period])
  return periods
})

type Period = { startsAt: string; endsAt: string; product: string; variant: string | null }

function describeMembership(periods: readonly Period[], reader: RecordReader) {
  const last = periods.at(-1)
  if (!last) return { membership: 'None' }
  const current = periods.find(({ startsAt, endsAt }) => startsAt <= reader.nowIso && endsAt > reader.nowIso)
  const next = periods.find(({ startsAt }) => startsAt > reader.nowIso)
  const { product, variant } = current ?? next ?? last
  return {
    membership: current ? 'Active' : next ? 'Upcoming' : 'Ended',
    plan: variant ? `${product} · ${variant}` : product,
    ends_on: dayOf(last.endsAt, reader),
  }
}

const loadDebts = Effect.fnUntraced(function* (organizationId: string, memberIds: readonly string[] | undefined) {
  const database = yield* Database
  const rows = yield* database.query((db) =>
    db
      .select({ memberId: sales.memberId, minor: sql<number>`sum(${sales.totalMinor} - ${sales.paidMinor})` })
      .from(sales)
      .where(
        and(
          eq(sales.organizationId, organizationId),
          isNull(sales.voidedAt),
          memberIds && inArray(sales.memberId, [...memberIds]),
        ),
      )
      .groupBy(sales.memberId),
  )
  return new Map(rows.map(({ memberId, minor }) => [memberId, minor]))
})

export const loadMembers = Effect.fnUntraced(function* (reader: RecordReader, filter: RecordFilter) {
  const { id: organizationId, currency } = reader.organization
  const ids = filter.memberId === undefined ? filter.ids : [filter.memberId]
  const database = yield* Database
  const rows = yield* database.query((db) =>
    db
      .select()
      .from(members)
      .where(and(eq(members.organizationId, organizationId), ids && inArray(members.id, [...ids])))
      .orderBy(asc(sql`lower(${members.name})`), asc(members.id))
      .limit(MAX_ROWS),
  )
  const periods = yield* loadPeriods(organizationId, ids)
  const debts = reader.permissions.includes('purchases:read') ? yield* loadDebts(organizationId, ids) : null
  const amount = amounts(currency)
  return rows.map(
    ({ id, name, email, createdAt }): Row => ({
      id,
      at: createdAt,
      values: only({
        name,
        email,
        ...describeMembership(periods.get(id) ?? [], reader),
        owes: debts && amount(debts.get(id) ?? 0),
        joined_on: dayOf(createdAt, reader),
      }),
    }),
  )
})
