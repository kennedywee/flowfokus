import { and, eq, or } from 'drizzle-orm'
import { DateTime, Effect, Predicate } from 'effect'
import { Hono } from 'hono'
import { Database } from '../../db/client.ts'
import { products, productVariants } from '../../db/schema.ts'
import { applyProductVariants, normalizeBenefits, replaceVariantBenefits } from '../../domain/catalog/index.ts'
import { loadStaffProducts } from '../../domain/serializers/index.ts'
import type { AppContext } from '../../env.ts'
import { getStaffOrganization, requirePermission } from '../../http/auth.ts'
import { apiError } from '../../http/errors.ts'
import { readJsonObject } from '../../http/idempotency.ts'
import { effectHandler } from '../../http/runtime.ts'

export const staffProductRoutes = new Hono<AppContext>()

staffProductRoutes.get(
  '/products',
  requirePermission('products:read'),
  effectHandler((c) =>
    Effect.gen(function* () {
      const organization = yield* getStaffOrganization(c)
      const data = yield* loadStaffProducts(organization.id)
      return c.json({ data })
    }),
  ),
)

staffProductRoutes.post(
  '/products',
  requirePermission('products:create'),
  effectHandler((c) =>
    Effect.gen(function* () {
      const database = yield* Database
      const organization = yield* getStaffOrganization(c)
      const body = yield* readJsonObject(c)
      const name = Predicate.isString(body.name) ? body.name.trim() : ''
      const description =
        Predicate.isString(body.description) && body.description.trim() ? body.description.trim() : null
      const published = body.published === true
      const kind = body.kind === undefined ? 'membership' : body.kind

      if (kind !== 'membership' && kind !== 'pass') {
        return yield* apiError(400, 'bad_request', 'kind must be membership or pass')
      }
      if (!name) {
        return yield* apiError(422, 'validation_failed', 'Product is invalid.', { name: ["can't be blank"] })
      }

      const productId = crypto.randomUUID()
      const nowIso = DateTime.formatIso(yield* DateTime.now)

      if ('variants' in body) {
        yield* database.query((db) =>
          db.insert(products).values({
            id: productId,
            organizationId: organization.id,
            name,
            description,
            kind,
            published,
            position: 0,
            createdAt: nowIso,
            updatedAt: nowIso,
          }),
        )
        yield* applyProductVariants(organization, productId, body.variants, nowIso)
      } else {
        const normalized = yield* normalizeBenefits(organization.id, body.benefits)
        yield* database.query((db) =>
          db.insert(products).values({
            id: productId,
            organizationId: organization.id,
            name,
            description,
            kind,
            published,
            position: 0,
            createdAt: nowIso,
            updatedAt: nowIso,
          }),
        )
        const variantId = crypto.randomUUID()
        yield* database.query((db) =>
          db.insert(productVariants).values({
            id: variantId,
            organizationId: organization.id,
            productId,
            name: null,
            position: 0,
            createdAt: nowIso,
            updatedAt: nowIso,
          }),
        )
        yield* replaceVariantBenefits(organization.id, productId, variantId, normalized, nowIso)
      }

      const [created] = yield* loadStaffProducts(organization.id, productId)
      return c.json({ data: created }, 201)
    }),
  ),
)

staffProductRoutes.patch(
  '/products/:id',
  requirePermission('products:update'),
  effectHandler((c) =>
    Effect.gen(function* () {
      const database = yield* Database
      const organization = yield* getStaffOrganization(c)
      const productId = c.req.param('id')

      const rows = yield* database.query((db) =>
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
      const product = rows[0]
      if (!product) return yield* apiError(404, 'not_found', 'The record was not found.')

      const body = yield* readJsonObject(c)
      const nowIso = DateTime.formatIso(yield* DateTime.now)
      const name = 'name' in body ? (Predicate.isString(body.name) ? body.name.trim() : '') : product.name
      const description =
        'description' in body
          ? Predicate.isString(body.description) && body.description.trim()
            ? body.description.trim()
            : null
          : product.description
      const published = 'published' in body ? Boolean(body.published) : product.published

      if (!name) {
        return yield* apiError(422, 'validation_failed', 'Product is invalid.', { name: ["can't be blank"] })
      }

      yield* database.query((db) =>
        db.update(products).set({ name, description, published, updatedAt: nowIso }).where(eq(products.id, product.id)),
      )

      if ('variants' in body) {
        yield* applyProductVariants(organization, product.id, body.variants, nowIso)
      } else if ('benefits' in body) {
        const normalized = yield* normalizeBenefits(organization.id, body.benefits)
        const variants = yield* database.query((db) =>
          db
            .select()
            .from(productVariants)
            .where(and(eq(productVariants.organizationId, organization.id), eq(productVariants.productId, product.id))),
        )
        const defaultVariant = variants.find((v) => v.archivedAt === null) ?? variants[0]
        if (defaultVariant) {
          yield* replaceVariantBenefits(organization.id, product.id, defaultVariant.id, normalized, nowIso)
        }
      }

      const [updated] = yield* loadStaffProducts(organization.id, product.id)
      return c.json({ data: updated })
    }),
  ),
)
