import { and, eq, isNull } from 'drizzle-orm'
import { Effect } from 'effect'
import { Database } from '../../db/client.ts'
import { fulfillments, locations, members, membershipPeriods, memberships, saleLineItems, sales } from '../../db/schema.ts'
import type { OrganizationRow } from '../../env.ts'
import { apiError } from '../../http/errors.ts'
import { assertSameFingerprint, requestFingerprint } from '../../http/idempotency.ts'
import { prepareSaleNumber } from './shared.ts'

export const recordRenewalSale = Effect.fn('Sales.recordRenewalSale')(function* (
  organization: OrganizationRow,
  actorUserId: string,
  idempotencyKey: string,
  memberId: string,
  locationId: string,
  nowIso: string,
) {
  const database = yield* Database
  const fp = yield* requestFingerprint({ renewal: true, member_id: memberId, location_id: locationId })
  const existing = yield* database.query((db) =>
    db
      .select()
      .from(sales)
      .where(and(eq(sales.organizationId, organization.id), eq(sales.idempotencyKey, idempotencyKey)))
      .limit(1),
  )
  if (existing[0]) {
    yield* assertSameFingerprint(existing[0].requestFingerprint, fp)
    return { saleId: existing[0].id, created: false }
  }

  const [memberRows, locationRows] = yield* Effect.all(
    [
      database.query((db) =>
        db
          .select()
          .from(members)
          .where(and(eq(members.organizationId, organization.id), eq(members.id, memberId)))
          .limit(1),
      ),
      database.query((db) =>
        db
          .select()
          .from(locations)
          .where(and(eq(locations.organizationId, organization.id), eq(locations.id, locationId)))
          .limit(1),
      ),
    ],
    { concurrency: 'unbounded' },
  )
  const errors: Record<string, string[]> = {}
  if (!memberRows[0]) errors.member_id = ['was not found']
  if (!locationRows[0]) errors.location_id = ['was not found']
  if (Object.keys(errors).length > 0) {
    return yield* apiError(422, 'validation_failed', 'Sale is invalid.', errors)
  }

  const membershipRows = yield* database.query((db) =>
    db
      .select()
      .from(memberships)
      .where(and(eq(memberships.organizationId, organization.id), eq(memberships.memberId, memberId)))
      .limit(1),
  )
  const membership = membershipRows[0]
  if (!membership) {
    return yield* apiError(
      422,
      'renewal_unavailable',
      'This member has no fulfilled membership to renew. Sell a new membership instead.',
    )
  }

  const periodRows = yield* database.query((db) =>
    db
      .select({ period: membershipPeriods, lineItem: saleLineItems })
      .from(membershipPeriods)
      .innerJoin(
        fulfillments,
        and(eq(fulfillments.id, membershipPeriods.fulfillmentId), eq(fulfillments.organizationId, organization.id)),
      )
      .innerJoin(
        saleLineItems,
        and(eq(saleLineItems.id, fulfillments.saleLineItemId), eq(saleLineItems.organizationId, organization.id)),
      )
      .where(
        and(
          eq(membershipPeriods.organizationId, organization.id),
          eq(membershipPeriods.membershipId, membership.id),
          isNull(membershipPeriods.revokedAt),
        ),
      ),
  )

  const latest = periodRows.sort((a, b) => (a.period.endsAt > b.period.endsAt ? -1 : 1))[0]
  if (!latest) {
    return yield* apiError(
      422,
      'renewal_unavailable',
      'This member has no fulfilled membership to renew. Sell a new membership instead.',
    )
  }

  const agreed = latest.lineItem
  const { sequence, number, advanceStatement } = yield* prepareSaleNumber(organization.id, nowIso)
  const saleId = crypto.randomUUID()

  yield* database.batch((db) => [
    advanceStatement(db),
    db.insert(sales).values({
      id: saleId,
      organizationId: organization.id,
      memberId,
      locationId,
      createdByUserId: actorUserId,
      currency: agreed.currency,
      totalMinor: agreed.totalMinor,
      paidMinor: 0,
      refundedMinor: 0,
      purchasedAt: nowIso,
      idempotencyKey,
      requestFingerprint: fp,
      renewsLineItemId: agreed.id,
      channel: 'desk',
      attendees: [],
      numberSequence: sequence,
      number,
      createdAt: nowIso,
      updatedAt: nowIso,
    }),
    db.insert(saleLineItems).values({
      id: crypto.randomUUID(),
      organizationId: organization.id,
      saleId,
      priceId: agreed.priceId,
      productId: agreed.productId,
      variantId: agreed.variantId,
      productName: agreed.productName,
      variantName: agreed.variantName,
      priceLabel: agreed.priceLabel,
      quantity: agreed.quantity,
      unitAmountMinor: agreed.unitAmountMinor,
      totalMinor: agreed.totalMinor,
      currency: agreed.currency,
      terms: agreed.terms,
      createdAt: nowIso,
      updatedAt: nowIso,
    }),
  ])

  return { saleId, created: true }
})
