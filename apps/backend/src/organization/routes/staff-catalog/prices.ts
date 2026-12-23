import { and, eq, isNull, ne, or } from 'drizzle-orm'
import { DateTime, Effect, Predicate } from 'effect'
import { Hono } from 'hono'
import { Database } from '../../db/client.ts'
import { prices, products, productVariants } from '../../db/schema.ts'
import { MAX_DURATION_DAYS } from '../../domain/catalog/index.ts'
import { loadOfferedPrices } from '../../domain/objects/index.ts'
import { loadStaffProducts } from '../../domain/serializers/index.ts'
import { requirePermission } from '../../auth.ts'
import { apiError } from '../../../http/errors.ts'
import { type AppContext, effectHandler, jsonTransactionHandler, transactionHandler } from '../../runtime.ts'

export const staffPriceRoutes = new Hono<AppContext>()

staffPriceRoutes.get(
  '/prices',
  requirePermission('products:read'),
  effectHandler((c) => Effect.map(loadOfferedPrices(c.env.caller.organization.id), (data) => c.json({ data }))),
)

staffPriceRoutes.post(
  '/products/:product_id/prices',
  requirePermission('products:update'),
  jsonTransactionHandler((c, body) =>
    Effect.gen(function* () {
      const database = yield* Database
      const organization = c.env.caller.organization
      const productId = c.req.param('product_id')

      const productRows = yield* database.query((db) =>
        db
          .select()
          .from(products)
          .where(
            and(
              eq(products.organizationId, organization.id),
              eq(products.id, productId),
              or(eq(products.kind, 'membership'), eq(products.kind, 'pass')),
            ),
          )
          .limit(1),
      )
      if (!productRows[0]) return yield* apiError(404, 'not_found', 'The record was not found.')

      const label = Predicate.isString(body.label) ? body.label.trim() : ''
      const amountMinor = body.amount_minor
      const durationDays = body.duration_days
      const requestedVariantId =
        Predicate.isString(body.variant_id) && body.variant_id.trim() ? body.variant_id.trim() : null

      const errors: Record<string, string[]> = {}
      if (!label) errors.label = ["can't be blank"]
      if (!Predicate.isNumber(amountMinor) || !Number.isInteger(amountMinor) || amountMinor < 0) {
        errors.amount_minor = ['must be greater than or equal to 0']
      }
      if (
        !Predicate.isNumber(durationDays) ||
        !Number.isInteger(durationDays) ||
        durationDays < 1 ||
        durationDays > MAX_DURATION_DAYS
      ) {
        errors.duration_days = [`must be between 1 and ${MAX_DURATION_DAYS}`]
      }
      if (Object.keys(errors).length > 0) {
        return yield* apiError(422, 'validation_failed', 'Price is invalid.', errors)
      }

      const variantRows = yield* database.query((db) =>
        db
          .select()
          .from(productVariants)
          .where(and(eq(productVariants.organizationId, organization.id), eq(productVariants.productId, productId))),
      )
      const variant = requestedVariantId
        ? variantRows.find((v) => v.id === requestedVariantId)
        : (variantRows.find((v) => v.archivedAt === null) ?? variantRows[0])
      if (!variant) {
        return yield* apiError(422, 'validation_failed', 'Price is invalid.', {
          variant_id: ['must belong to the product'],
        })
      }
      if (variant.archivedAt !== null) {
        return yield* apiError(422, 'validation_failed', 'Price is invalid.', { variant_id: ['is archived'] })
      }

      const nowIso = DateTime.formatIso(yield* DateTime.now)
      const validAmount = amountMinor as number
      const validDuration = durationDays as number
      yield* database.query((db) =>
        db.insert(prices).values({
          id: crypto.randomUUID(),
          organizationId: organization.id,
          productId,
          variantId: variant.id,
          label,
          amountMinor: validAmount,
          currency: organization.currency,
          durationDays: validDuration,
          available: true,
          createdAt: nowIso,
          updatedAt: nowIso,
        }),
      )

      const [updated] = yield* loadStaffProducts(organization.id, productId)
      return c.json({ data: updated }, 201)
    }),
  ),
)

staffPriceRoutes.patch(
  '/prices/:id',
  requirePermission('products:update'),
  jsonTransactionHandler((c, body) =>
    Effect.gen(function* () {
      const database = yield* Database
      const organization = c.env.caller.organization
      const priceId = c.req.param('id')

      const rows = yield* database.query((db) =>
        db
          .select()
          .from(prices)
          .where(and(eq(prices.organizationId, organization.id), eq(prices.id, priceId)))
          .limit(1),
      )
      const price = rows[0]
      if (!price) return yield* apiError(404, 'not_found', 'The record was not found.')

      const label = 'label' in body ? (Predicate.isString(body.label) ? body.label.trim() : '') : price.label
      const available = 'available' in body ? Boolean(body.available) : price.available

      const errors: Record<string, string[]> = {}
      if (!label) errors.label = ["can't be blank"]
      if (price.archivedAt !== null && available !== price.available) {
        errors.available = ['cannot change on an archived price']
      }
      if (Object.keys(errors).length > 0) {
        return yield* apiError(422, 'validation_failed', 'Price is invalid.', errors)
      }

      const nowIso = DateTime.formatIso(yield* DateTime.now)
      yield* database.query((db) =>
        db.update(prices).set({ label, available, updatedAt: nowIso }).where(eq(prices.id, price.id)),
      )

      const [updated] = yield* loadStaffProducts(organization.id, price.productId)
      return c.json({ data: updated })
    }),
  ),
)

staffPriceRoutes.post(
  '/prices/:id/archive',
  requirePermission('products:update'),
  transactionHandler((c) =>
    Effect.gen(function* () {
      const database = yield* Database
      const organization = c.env.caller.organization
      const priceId = c.req.param('id')

      const rows = yield* database.query((db) =>
        db
          .select()
          .from(prices)
          .where(and(eq(prices.organizationId, organization.id), eq(prices.id, priceId)))
          .limit(1),
      )
      const price = rows[0]
      if (!price) return yield* apiError(404, 'not_found', 'The record was not found.')

      if (price.archivedAt === null) {
        const nowIso = DateTime.formatIso(yield* DateTime.now)
        yield* database.query((db) =>
          db
            .update(prices)
            .set({ available: false, archivedAt: nowIso, updatedAt: nowIso })
            .where(eq(prices.id, price.id)),
        )
      }

      const [updated] = yield* loadStaffProducts(organization.id, price.productId)
      return c.json({ data: updated })
    }),
  ),
)

staffPriceRoutes.post(
  '/variants/:id/archive',
  requirePermission('products:update'),
  transactionHandler((c) =>
    Effect.gen(function* () {
      const database = yield* Database
      const organization = c.env.caller.organization
      const variantId = c.req.param('id')

      const rows = yield* database.query((db) =>
        db
          .select()
          .from(productVariants)
          .where(and(eq(productVariants.organizationId, organization.id), eq(productVariants.id, variantId)))
          .limit(1),
      )
      const variant = rows[0]
      if (!variant) return yield* apiError(404, 'not_found', 'The record was not found.')

      if (variant.archivedAt === null) {
        const otherLive = yield* database.query((db) =>
          db
            .select({ id: productVariants.id })
            .from(productVariants)
            .where(
              and(
                eq(productVariants.organizationId, organization.id),
                eq(productVariants.productId, variant.productId),
                isNull(productVariants.archivedAt),
                ne(productVariants.id, variant.id),
              ),
            )
            .limit(1),
        )
        if (!otherLive[0]) {
          return yield* apiError(422, 'last_variant', 'A product keeps at least one variant.')
        }

        const nowIso = DateTime.formatIso(yield* DateTime.now)
        yield* database.batch((db) => [
          db
            .update(productVariants)
            .set({ archivedAt: nowIso, updatedAt: nowIso })
            .where(eq(productVariants.id, variant.id)),
          db
            .update(prices)
            .set({ available: false, archivedAt: nowIso, updatedAt: nowIso })
            .where(
              and(
                eq(prices.organizationId, organization.id),
                eq(prices.variantId, variant.id),
                isNull(prices.archivedAt),
              ),
            ),
        ])
      }

      const [updated] = yield* loadStaffProducts(organization.id, variant.productId)
      return c.json({ data: updated })
    }),
  ),
)
