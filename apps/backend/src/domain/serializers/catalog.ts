import type { Schemas } from '@flowfokus/api'
import { and, asc, eq, or } from 'drizzle-orm'
import { Effect } from 'effect'
import { Database } from '../../db/client.ts'
import {
  type PriceRow,
  prices,
  type ProductBenefitRow,
  productBenefits,
  products,
  type ProductVariantRow,
  productVariants,
} from '../../db/schema.ts'

export function serializePrice(price: PriceRow): Schemas['Price'] {
  return {
    id: price.id,
    variant_id: price.variantId,
    label: price.label,
    amount_minor: price.amountMinor,
    currency: price.currency,
    duration_days: price.durationDays,
    available: price.available && price.archivedAt === null,
    archived_at: price.archivedAt,
  }
}

function serializeBenefit(benefit: ProductBenefitRow): Schemas['Benefit'] {
  return {
    id: benefit.id,
    kind: benefit.kind,
    name: benefit.name,
    usage_limit: benefit.usageLimit,
    location_id: benefit.locationId,
    program_ids: benefit.programIds,
    program_kind: benefit.programKind,
  }
}

export const loadStaffProducts = Effect.fn('Serializers.loadStaffProducts')(function* (
  organizationId: string,
  productId?: string,
) {
  const database = yield* Database
  const productFilter = productId
    ? and(eq(products.organizationId, organizationId), eq(products.id, productId))
    : and(
        eq(products.organizationId, organizationId),
        or(eq(products.kind, 'membership'), eq(products.kind, 'pass')),
      )

  const [productRows, variantRows, benefitRows, priceRows] = yield* Effect.all(
    [
      database.query((db) =>
        db.select().from(products).where(productFilter).orderBy(asc(products.position), asc(products.name)),
      ),
      database.query((db) =>
        db
          .select()
          .from(productVariants)
          .where(
            productId
              ? and(eq(productVariants.organizationId, organizationId), eq(productVariants.productId, productId))
              : eq(productVariants.organizationId, organizationId),
          )
          .orderBy(asc(productVariants.position), asc(productVariants.createdAt)),
      ),
      database.query((db) =>
        db
          .select()
          .from(productBenefits)
          .where(
            productId
              ? and(eq(productBenefits.organizationId, organizationId), eq(productBenefits.productId, productId))
              : eq(productBenefits.organizationId, organizationId),
          )
          .orderBy(asc(productBenefits.createdAt)),
      ),
      database.query((db) =>
        db
          .select()
          .from(prices)
          .where(
            productId
              ? and(eq(prices.organizationId, organizationId), eq(prices.productId, productId))
              : eq(prices.organizationId, organizationId),
          )
          .orderBy(asc(prices.amountMinor), asc(prices.createdAt)),
      ),
    ],
    { concurrency: 'unbounded' },
  )

  const benefitsByVariant = new Map<string, Schemas['Benefit'][]>()
  for (const row of benefitRows) {
    const list = benefitsByVariant.get(row.variantId) ?? []
    list.push(serializeBenefit(row))
    benefitsByVariant.set(row.variantId, list)
  }

  const pricesByVariant = new Map<string, Schemas['Price'][]>()
  for (const row of priceRows) {
    const list = pricesByVariant.get(row.variantId) ?? []
    list.push(serializePrice(row))
    pricesByVariant.set(row.variantId, list)
  }

  const variantsByProduct = new Map<string, ProductVariantRow[]>()
  for (const row of variantRows) {
    const list = variantsByProduct.get(row.productId) ?? []
    list.push(row)
    variantsByProduct.set(row.productId, list)
  }

  return productRows.map((product): Schemas['StaffProduct'] => {
    const pVariants = variantsByProduct.get(product.id) ?? []
    const defaultVariant = pVariants.find((v) => v.archivedAt === null) ?? pVariants[0]
    const allPrices = pVariants
      .flatMap((v) => pricesByVariant.get(v.id) ?? [])
      .sort((a, b) => a.amount_minor - b.amount_minor)

    return {
      id: product.id,
      name: product.name,
      description: product.description,
      published: product.published,
      kind: product.kind,
      program_id: product.programId,
      benefits: defaultVariant ? (benefitsByVariant.get(defaultVariant.id) ?? []) : [],
      prices: allPrices,
      variants: pVariants.map((variant) => ({
        id: variant.id,
        name: variant.name,
        archived_at: variant.archivedAt,
        benefits: benefitsByVariant.get(variant.id) ?? [],
        prices: pricesByVariant.get(variant.id) ?? [],
      })),
    }
  })
})
