import type { AppBatchItem, AppDb } from '../../db/client.ts'
import {
  benefitGrants,
  entitlements,
  fulfillments,
  type SaleLineItemRow,
  type SaleRow,
  type StoredLineTerms,
} from '../../db/schema.ts'

export interface FulfillmentContext {
  organizationId: string
  timezone: string
  sale: SaleRow
  line: SaleLineItemRow
  terms: StoredLineTerms
  actorUserId: string | null
  earlyReason: string | null
  balance: number
  nowIso: string
}

export function buildFulfillmentStatement(
  db: AppDb,
  ctx: FulfillmentContext,
  fulfillmentId: string,
  membershipId: string | null,
): AppBatchItem {
  return db.insert(fulfillments).values({
    id: fulfillmentId,
    organizationId: ctx.organizationId,
    saleLineItemId: ctx.line.id,
    memberId: ctx.sale.memberId,
    membershipId,
    fulfilledByUserId: ctx.actorUserId,
    fulfilledAt: ctx.nowIso,
    earlyReason: ctx.earlyReason,
    unpaidMinor: ctx.balance,
    createdAt: ctx.nowIso,
    updatedAt: ctx.nowIso,
  })
}

export function buildBenefitGrantStatements(
  db: AppDb,
  ctx: FulfillmentContext,
  fulfillmentId: string,
  membershipPeriodId: string | null,
  grantStartsAt: string,
  grantEndsAt: string,
): AppBatchItem[] {
  const grantId = crypto.randomUUID()
  return [
    db.insert(benefitGrants).values({
      id: grantId,
      organizationId: ctx.organizationId,
      memberId: ctx.sale.memberId,
      fulfillmentId,
      membershipPeriodId,
      origin: 'purchase',
      grantedAt: ctx.nowIso,
      createdAt: ctx.nowIso,
      updatedAt: ctx.nowIso,
    }),
    ...ctx.terms.benefits.map((benefit) => {
      const scaledLimit = benefit.usage_limit === null ? null : benefit.usage_limit * ctx.line.quantity
      return db.insert(entitlements).values({
        id: crypto.randomUUID(),
        organizationId: ctx.organizationId,
        benefitGrantId: grantId,
        memberId: ctx.sale.memberId,
        locationId: benefit.location_id,
        kind: benefit.kind,
        name: benefit.name,
        startsAt: grantStartsAt,
        endsAt: grantEndsAt,
        usageLimit: scaledLimit,
        usedCount: 0,
        programIds: benefit.program_ids,
        programKind: benefit.program_kind,
        occurrenceId: null,
        createdAt: ctx.nowIso,
        updatedAt: ctx.nowIso,
      })
    }),
  ]
}
