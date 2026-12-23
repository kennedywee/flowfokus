import { and, desc, eq, isNull } from 'drizzle-orm'
import { Effect } from 'effect'
import { Database, transact } from '../../db/client.ts'
import { fulfillments, locations, members, membershipPeriods, memberships, saleLineItems, sales } from '../../db/schema.ts'
import type { OrganizationRow } from '../../../directory/schema.ts'
import { apiError } from '../../../http/errors.ts'
import { assertSameFingerprint, requestFingerprint } from '../../../http/idempotency.ts'
import { byStaff, recordSaleEvent } from '../events/index.ts'
import { reportEvent } from '../objects/events.ts'
import { takeSaleNumber } from './numbering.ts'

export const loadRenewedLine = Effect.fn('Sales.loadRenewedLine')(function* (organizationId: string, memberId: string) {
  const database = yield* Database
  const [latest] = yield* database.query((db) =>
    db
      .select({ line: saleLineItems })
      .from(membershipPeriods)
      .innerJoin(
        memberships,
        and(eq(memberships.id, membershipPeriods.membershipId), eq(memberships.organizationId, organizationId)),
      )
      .innerJoin(
        fulfillments,
        and(eq(fulfillments.id, membershipPeriods.fulfillmentId), eq(fulfillments.organizationId, organizationId)),
      )
      .innerJoin(
        saleLineItems,
        and(eq(saleLineItems.id, fulfillments.saleLineItemId), eq(saleLineItems.organizationId, organizationId)),
      )
      .where(
        and(
          eq(membershipPeriods.organizationId, organizationId),
          eq(memberships.memberId, memberId),
          isNull(membershipPeriods.revokedAt),
        ),
      )
      .orderBy(desc(membershipPeriods.endsAt))
      .limit(1),
  )
  return latest?.line ?? null
})

export const recordRenewalSale = Effect.fn('Sales.recordRenewalSale')(function* (
  organization: OrganizationRow,
  actorUserId: string,
  idempotencyKey: string,
  memberId: string,
  locationId: string,
  nowIso: string,
) {
  const database = yield* Database
  const fp = requestFingerprint({ renewal: true, member_id: memberId, location_id: locationId })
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
  )
  const errors: Record<string, string[]> = {}
  if (!memberRows[0]) errors.member_id = ['was not found']
  if (!locationRows[0]) errors.location_id = ['was not found']
  if (Object.keys(errors).length > 0) {
    return yield* apiError(422, 'validation_failed', 'Sale is invalid.', errors)
  }

  const agreed = yield* loadRenewedLine(organization.id, memberId)
  if (!agreed) {
    return yield* apiError(
      422,
      'renewal_unavailable',
      'This member has no fulfilled membership to renew. Sell a new membership instead.',
    )
  }

  const saleId = crypto.randomUUID()
  const saleNumber = yield* takeSaleNumber(organization.id, nowIso)

  yield* database.batch((db) => [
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
      ...saleNumber,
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

  const save = { actor: byStaff(actorUserId), nowIso }
  yield* recordSaleEvent(organization.id, 'sale.created', saleId, save)
  if (agreed.totalMinor === 0) yield* reportEvent(organization, { kind: 'sale.paid', saleId }, save)
  return { saleId, created: true }
}, transact)
