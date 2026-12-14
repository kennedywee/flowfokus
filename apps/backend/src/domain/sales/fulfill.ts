import { and, asc, eq, isNull } from 'drizzle-orm'
import { Effect } from 'effect'
import { Database, guardViolated, mapGuardError } from '../../db/client.ts'
import { fulfillments, membershipPeriods, memberships, saleLineItems } from '../../db/schema.ts'
import { apiError } from '../../http/errors.ts'
import { requireSaleById } from '../queries.ts'
import {
  buildBenefitGrantStatements,
  buildFulfillmentStatement,
  type FulfillmentContext,
} from './fulfill-shared.ts'
import { fulfillTicketLine } from './fulfill-ticket.ts'
import { addDaysIso } from './shared.ts'

const fulfillMembershipLine = Effect.fn('Sales.fulfillMembershipLine')(function* (ctx: FulfillmentContext) {
  const database = yield* Database
  const membershipRows = yield* database.query((db) =>
    db
      .select()
      .from(memberships)
      .where(and(eq(memberships.organizationId, ctx.organizationId), eq(memberships.memberId, ctx.sale.memberId)))
      .limit(1),
  )
  const existingMembership = membershipRows[0]
  const membershipId = existingMembership?.id ?? crypto.randomUUID()

  const existingPeriods = existingMembership
    ? yield* database.query((db) =>
        db
          .select()
          .from(membershipPeriods)
          .where(
            and(
              eq(membershipPeriods.organizationId, ctx.organizationId),
              eq(membershipPeriods.membershipId, membershipId),
              isNull(membershipPeriods.revokedAt),
            ),
          ),
      )
    : []
  const maxEnd = existingPeriods.reduce<string | null>(
    (max, p) => (max === null || p.endsAt > max ? p.endsAt : max),
    null,
  )
  const grantStartsAt = maxEnd && maxEnd > ctx.sale.purchasedAt ? maxEnd : ctx.sale.purchasedAt
  const grantEndsAt = addDaysIso(grantStartsAt, ctx.terms.duration_days ?? 30)

  const fulfillmentId = crypto.randomUUID()
  const periodId = crypto.randomUUID()
  yield* database.batch((db) => [
    ...(!existingMembership
      ? [
          db.insert(memberships).values({
            id: membershipId,
            organizationId: ctx.organizationId,
            memberId: ctx.sale.memberId,
            createdAt: ctx.nowIso,
            updatedAt: ctx.nowIso,
          }),
        ]
      : []),
    buildFulfillmentStatement(db, ctx, fulfillmentId, membershipId),
    db.insert(membershipPeriods).values({
      id: periodId,
      organizationId: ctx.organizationId,
      membershipId,
      fulfillmentId,
      startsAt: grantStartsAt,
      endsAt: grantEndsAt,
      createdAt: ctx.nowIso,
      updatedAt: ctx.nowIso,
    }),
    ...buildBenefitGrantStatements(db, ctx, fulfillmentId, periodId, grantStartsAt, grantEndsAt),
  ])
})

export const fulfillSaleItems = Effect.fn('Sales.fulfillSaleItems')(function* (
  organizationId: string,
  saleId: string,
  options: {
    actorUserId: string | null
    earlyReason: string | null
    lineItemIds: string[] | null
    nowIso: string
  },
) {
  const database = yield* Database
  const sale = yield* requireSaleById(organizationId, saleId)

  const allLines = yield* database.query((db) =>
    db
      .select()
      .from(saleLineItems)
      .where(and(eq(saleLineItems.organizationId, organizationId), eq(saleLineItems.saleId, sale.id)))
      .orderBy(asc(saleLineItems.createdAt), asc(saleLineItems.id)),
  )

  const chosen = options.lineItemIds
    ? allLines.filter((line) => options.lineItemIds!.includes(line.id))
    : allLines
  if (options.lineItemIds && chosen.length !== new Set(options.lineItemIds).size) {
    return yield* apiError(404, 'not_found', 'A chosen item is not on this sale.')
  }

  let anyCreated = false
  for (const line of chosen) {
    const existingFulfillment = yield* database.query((db) =>
      db.select().from(fulfillments).where(eq(fulfillments.saleLineItemId, line.id)).limit(1),
    )
    if (existingFulfillment[0]) continue

    if (sale.voidedAt !== null) {
      return yield* apiError(422, 'sale_voided', 'This sale is void. Record a new sale instead.')
    }
    const balance = sale.totalMinor - sale.paidMinor
    const earlyReason = balance > 0 ? options.earlyReason?.trim() || null : null
    if (balance > 0 && !earlyReason) {
      return yield* apiError(
        422,
        'sale_not_paid',
        `The sale has an unpaid balance of ${balance}. Record full payment first.`,
      )
    }

    const terms = line.terms
    const ctx: FulfillmentContext = {
      organizationId,
      sale,
      line,
      terms,
      actorUserId: options.actorUserId,
      earlyReason,
      balance,
      nowIso: options.nowIso,
    }

    if (terms.kind === 'membership') {
      yield* fulfillMembershipLine(ctx).pipe(
        Effect.retry({ times: 3, while: guardViolated('membership_period_overlap') }),
      )
    } else if (terms.kind === 'ticket') {
      yield* fulfillTicketLine(ctx)
    } else {
      const fulfillmentId = crypto.randomUUID()
      const grantEndsAt = addDaysIso(sale.purchasedAt, terms.duration_days ?? 30)
      yield* database.batch((db) => [
        buildFulfillmentStatement(db, ctx, fulfillmentId, null),
        ...buildBenefitGrantStatements(db, ctx, fulfillmentId, null, sale.purchasedAt, grantEndsAt),
      ])
    }

    anyCreated = true
  }

  return { created: anyCreated }
}, mapGuardError('sale_voided', () => apiError(422, 'sale_voided', 'This sale is void. Record a new sale instead.')))
