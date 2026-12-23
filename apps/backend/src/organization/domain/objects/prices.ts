import { and, asc, eq, inArray, isNull } from 'drizzle-orm'
import { Effect } from 'effect'
import { Database } from '../../db/client.ts'
import { prices, products, productVariants } from '../../db/schema.ts'

const MAX_PRICES = 200

const selectPrices = {
  id: prices.id,
  product: products.name,
  variant: productVariants.name,
  label: prices.label,
  amount_minor: prices.amountMinor,
  currency: prices.currency,
  duration_days: prices.durationDays,
}

const sameProduct = and(eq(products.id, prices.productId), eq(products.organizationId, prices.organizationId))
const sameVariant = and(eq(productVariants.id, prices.variantId), eq(productVariants.organizationId, prices.organizationId))

const isOffered = (organizationId: string) =>
  and(
    eq(prices.organizationId, organizationId),
    eq(prices.available, true),
    isNull(prices.archivedAt),
    isNull(productVariants.archivedAt),
  )

export const loadOfferedPriceIds = Effect.fnUntraced(function* (organizationId: string, ids: readonly string[]) {
  if (ids.length === 0) return new Set<string>()
  const database = yield* Database
  const rows = yield* database.query((db) =>
    db
      .select({ id: prices.id })
      .from(prices)
      .innerJoin(products, sameProduct)
      .innerJoin(productVariants, sameVariant)
      .where(and(isOffered(organizationId), inArray(prices.id, [...ids]))),
  )
  return new Set(rows.map(({ id }) => id))
})

export const loadOfferedPrices = Effect.fn('Objects.loadOfferedPrices')(function* (organizationId: string) {
  const database = yield* Database
  return yield* database.query((db) =>
    db
      .select(selectPrices)
      .from(prices)
      .innerJoin(products, sameProduct)
      .innerJoin(productVariants, sameVariant)
      .where(isOffered(organizationId))
      .orderBy(asc(products.position), asc(products.name), asc(productVariants.position), asc(prices.amountMinor), asc(prices.id))
      .limit(MAX_PRICES),
  )
})

export const loadPriceFacts = Effect.fnUntraced(function* (organizationId: string, id: string) {
  const database = yield* Database
  const [price] = yield* database.query((db) =>
    db
      .select(selectPrices)
      .from(prices)
      .innerJoin(products, sameProduct)
      .innerJoin(productVariants, sameVariant)
      .where(and(eq(prices.organizationId, organizationId), eq(prices.id, id)))
      .limit(1),
  )
  return price ?? null
})

export const loadPriceNames = Effect.fnUntraced(function* (organizationId: string, ids: readonly string[]) {
  const database = yield* Database
  const rows = yield* database.query((db) =>
    db
      .select(selectPrices)
      .from(prices)
      .innerJoin(products, sameProduct)
      .innerJoin(productVariants, sameVariant)
      .where(and(eq(prices.organizationId, organizationId), inArray(prices.id, [...ids]))),
  )
  return rows.map(({ id, product, variant, label }) => ({ id, name: [product, variant === label ? null : variant, label].filter(Boolean).join(' · ') }))
})
