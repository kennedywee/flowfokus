import { and, eq, gt, isNotNull, isNull, or } from 'drizzle-orm'
import { Effect } from 'effect'
import { Database } from '../db/client.ts'
import {
  bookings,
  features,
  organizations,
  prices,
  products,
  productVariants,
  programs,
  sales,
} from '../db/schema.ts'
import { apiError } from '../http/errors.ts'
import { parseStringArray } from './serializers.ts'

export function gymSiteFeatureEnabledJoin() {
  return and(
    eq(features.organizationId, organizations.id),
    eq(features.key, 'gym_site'),
    or(eq(features.state, 'on'), and(eq(features.state, 'labs'), eq(features.enabled, true))),
  )
}

export function fillingBookingCondition(organizationId: string, nowIso: string) {
  return and(
    eq(bookings.organizationId, organizationId),
    isNull(bookings.cancelledAt),
    or(isNotNull(bookings.confirmedAt), gt(bookings.heldUntil, nowIso)),
  )
}

export function benefitScopeCoversProgram(
  benefit: {
    readonly kind: string
    readonly locationId: string | null
    readonly programIds: string
    readonly programKind: string | null
  },
  program: { readonly id: string; readonly locationId: string; readonly kind: string },
  options: { readonly checkLocation?: boolean } = {},
): boolean {
  if (benefit.kind !== 'program_access') return false
  if (options.checkLocation !== false && benefit.locationId !== null && benefit.locationId !== program.locationId) {
    return false
  }
  const ids = parseStringArray(benefit.programIds)
  if (ids.length > 0) return ids.includes(program.id)
  if (benefit.programKind !== null) return benefit.programKind === program.kind
  return true
}

export const loadPriceWithProductAndVariant = Effect.fn('Queries.loadPriceWithProductAndVariant')(function* (
  organizationId: string,
  priceId: string,
) {
  const database = yield* Database
  const rows = yield* database.query((db) =>
    db
      .select({ price: prices, product: products, variant: productVariants })
      .from(prices)
      .innerJoin(products, and(eq(products.id, prices.productId), eq(products.organizationId, organizationId)))
      .innerJoin(
        productVariants,
        and(eq(productVariants.id, prices.variantId), eq(productVariants.organizationId, organizationId)),
      )
      .where(and(eq(prices.organizationId, organizationId), eq(prices.id, priceId)))
      .limit(1),
  )
  return rows[0] ?? null
})

export const requireSaleById = Effect.fn('Queries.requireSaleById')(function* (
  organizationId: string,
  saleId: string,
) {
  const database = yield* Database
  const rows = yield* database.query((db) =>
    db
      .select()
      .from(sales)
      .where(and(eq(sales.organizationId, organizationId), eq(sales.id, saleId)))
      .limit(1),
  )
  const sale = rows[0]
  if (!sale) return yield* apiError(404, 'not_found', 'The record was not found.')
  return sale
})

export const requireProgramById = Effect.fn('Queries.requireProgramById')(function* (
  organizationId: string,
  programId: string,
) {
  const database = yield* Database
  const rows = yield* database.query((db) =>
    db
      .select()
      .from(programs)
      .where(and(eq(programs.organizationId, organizationId), eq(programs.id, programId)))
      .limit(1),
  )
  const program = rows[0]
  if (!program) return yield* apiError(404, 'not_found', 'The record was not found.')
  return program
})

export const requireBookingById = Effect.fn('Queries.requireBookingById')(function* (
  organizationId: string,
  bookingId: string,
) {
  const database = yield* Database
  const rows = yield* database.query((db) =>
    db
      .select()
      .from(bookings)
      .where(and(eq(bookings.organizationId, organizationId), eq(bookings.id, bookingId)))
      .limit(1),
  )
  const booking = rows[0]
  if (!booking) return yield* apiError(404, 'not_found', 'The record was not found.')
  return booking
})
