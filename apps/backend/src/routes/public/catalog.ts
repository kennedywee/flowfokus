import type { Schemas } from '@flowfokus/api'
import { and, asc, eq, inArray, isNull } from 'drizzle-orm'
import { Effect } from 'effect'
import { Hono } from 'hono'
import { Database } from '../../db/client.ts'
import {
  locations,
  type PriceRow,
  prices,
  type ProductBenefitRow,
  productBenefits,
  products,
  type ProductVariantRow,
  productVariants,
  programs,
} from '../../db/schema.ts'
import { ApiEnv, type AppContext, isOnlinePaymentsEnabled } from '../../env.ts'
import { getOrganization } from '../../http/organization.ts'
import { effectHandler } from '../../http/runtime.ts'
import { OFFER_KINDS, serializeBenefit, serializePrice } from './shared.ts'

export const publicCatalogRoutes = new Hono<AppContext>()

publicCatalogRoutes.get(
  '/organization',
  effectHandler((c) =>
    Effect.gen(function* () {
      const database = yield* Database
      const env = yield* ApiEnv
      const organization = yield* getOrganization(c.get('organization'))

      const orgLocations = yield* database.query((db) =>
        db
          .select({ name: locations.name, address: locations.address })
          .from(locations)
          .where(eq(locations.organizationId, organization.id))
          .orderBy(asc(locations.name)),
      )

      const data: Schemas['PublicOrganization'] = {
        slug: organization.slug,
        name: organization.name,
        timezone: organization.timezone,
        currency: organization.currency,
        online_payments: isOnlinePaymentsEnabled(env),
        locations: orgLocations.map((location) => ({
          name: location.name,
          address: location.address,
        })),
      }

      return c.json({ data })
    }),
  ),
)

publicCatalogRoutes.get(
  '/products',
  effectHandler((c) =>
    Effect.gen(function* () {
      const database = yield* Database
      const organization = yield* getOrganization(c.get('organization'))

      const publishedOfferMatch = and(
        eq(products.organizationId, organization.id),
        eq(products.published, true),
        inArray(products.kind, [...OFFER_KINDS]),
      )

      const [orgLocations, publishedPrograms, offerProducts, variantRows, benefitRows, priceRows] = yield* Effect.all(
        [
          database.query((db) =>
            db
              .select({ id: locations.id, name: locations.name })
              .from(locations)
              .where(eq(locations.organizationId, organization.id)),
          ),
          database.query((db) =>
            db
              .select({ id: programs.id, name: programs.name })
              .from(programs)
              .where(and(eq(programs.organizationId, organization.id), eq(programs.published, true))),
          ),
          database.query((db) =>
            db.select().from(products).where(publishedOfferMatch).orderBy(asc(products.position), asc(products.name)),
          ),
          database.query((db) =>
            db
              .select({ variant: productVariants })
              .from(productVariants)
              .innerJoin(
                products,
                and(eq(products.id, productVariants.productId), eq(products.organizationId, organization.id)),
              )
              .where(
                and(
                  eq(productVariants.organizationId, organization.id),
                  isNull(productVariants.archivedAt),
                  publishedOfferMatch,
                ),
              )
              .orderBy(asc(productVariants.position), asc(productVariants.createdAt)),
          ),
          database.query((db) =>
            db
              .select({ benefit: productBenefits })
              .from(productBenefits)
              .innerJoin(
                products,
                and(eq(products.id, productBenefits.productId), eq(products.organizationId, organization.id)),
              )
              .where(and(eq(productBenefits.organizationId, organization.id), publishedOfferMatch))
              .orderBy(asc(productBenefits.createdAt)),
          ),
          database.query((db) =>
            db
              .select({ price: prices })
              .from(prices)
              .innerJoin(
                products,
                and(eq(products.id, prices.productId), eq(products.organizationId, organization.id)),
              )
              .where(
                and(
                  eq(prices.organizationId, organization.id),
                  eq(prices.available, true),
                  isNull(prices.archivedAt),
                  publishedOfferMatch,
                ),
              )
              .orderBy(asc(prices.amountMinor), asc(prices.createdAt)),
          ),
        ],
        { concurrency: 'unbounded' },
      )

      const locationNames = new Map(orgLocations.map((row) => [row.id, row.name]))
      const programNames = new Map(publishedPrograms.map((row) => [row.id, row.name]))

      if (offerProducts.length === 0) {
        return c.json({ data: [] satisfies Schemas['PublicProduct'][] })
      }

      const benefitsByVariant = new Map<string, ProductBenefitRow[]>()
      for (const { benefit } of benefitRows) {
        const list = benefitsByVariant.get(benefit.variantId) ?? []
        list.push(benefit)
        benefitsByVariant.set(benefit.variantId, list)
      }

      const pricesByVariant = new Map<string, PriceRow[]>()
      for (const { price } of priceRows) {
        const list = pricesByVariant.get(price.variantId) ?? []
        list.push(price)
        pricesByVariant.set(price.variantId, list)
      }

      const variantsByProduct = new Map<string, ProductVariantRow[]>()
      for (const { variant } of variantRows) {
        const list = variantsByProduct.get(variant.productId) ?? []
        list.push(variant)
        variantsByProduct.set(variant.productId, list)
      }

      const data: Schemas['PublicProduct'][] = []
      for (const product of offerProducts) {
        const liveVariants = variantsByProduct.get(product.id) ?? []
        const soldVariants = liveVariants.filter((variant) => (pricesByVariant.get(variant.id)?.length ?? 0) > 0)
        if (soldVariants.length === 0) continue

        const firstVariant = soldVariants[0]
        if (!firstVariant) continue

        data.push({
          id: product.id,
          name: product.name,
          description: product.description,
          kind: product.kind,
          benefits: (benefitsByVariant.get(firstVariant.id) ?? []).map((benefit) =>
            serializeBenefit(benefit, locationNames, programNames),
          ),
          prices: soldVariants.flatMap((variant) => (pricesByVariant.get(variant.id) ?? []).map(serializePrice)),
          variants: soldVariants.map((variant) => ({
            id: variant.id,
            name: variant.name,
            benefits: (benefitsByVariant.get(variant.id) ?? []).map((benefit) =>
              serializeBenefit(benefit, locationNames, programNames),
            ),
            prices: (pricesByVariant.get(variant.id) ?? []).map(serializePrice),
          })),
        })
      }

      return c.json({ data })
    }),
  ),
)
