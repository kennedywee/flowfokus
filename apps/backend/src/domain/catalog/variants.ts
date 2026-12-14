import { and, eq, isNull } from 'drizzle-orm'
import { Effect, Predicate } from 'effect'
import { Database } from '../../db/client.ts'
import { prices, productVariants } from '../../db/schema.ts'
import type { OrganizationRow } from '../../env.ts'
import { apiError } from '../../http/errors.ts'
import { normalizeBenefits, replaceVariantBenefits } from './benefits.ts'

export const MAX_DURATION_DAYS = 3660

const setVariantPrice = Effect.fn('Catalog.setVariantPrice')(function* (
  organization: OrganizationRow,
  productId: string,
  variantId: string,
  rawPrice: Record<string, unknown>,
  nowIso: string,
) {
  const amountMinor = rawPrice.amount_minor
  const durationDays = rawPrice.duration_days
  if (!Predicate.isNumber(amountMinor) || !Number.isInteger(amountMinor) || amountMinor < 0) {
    return yield* apiError(422, 'validation_failed', 'Price is invalid.', { amount_minor: ['must be 0 or more'] })
  }
  if (
    !Predicate.isNumber(durationDays) ||
    !Number.isInteger(durationDays) ||
    durationDays < 1 ||
    durationDays > MAX_DURATION_DAYS
  ) {
    return yield* apiError(422, 'validation_failed', 'Price is invalid.', {
      duration_days: [`must be between 1 and ${MAX_DURATION_DAYS}`],
    })
  }
  const label =
    Predicate.isString(rawPrice.label) && rawPrice.label.trim() ? rawPrice.label.trim() : `${durationDays} days`

  const database = yield* Database
  const livePrices = yield* database.query((db) =>
    db
      .select()
      .from(prices)
      .where(
        and(eq(prices.organizationId, organization.id), eq(prices.variantId, variantId), isNull(prices.archivedAt)),
      ),
  )

  const current = livePrices.find((p) => p.available) ?? livePrices[0]
  if (current && current.amountMinor === amountMinor && current.durationDays === durationDays) {
    if (Predicate.isString(rawPrice.label) && rawPrice.label.trim() && rawPrice.label.trim() !== current.label) {
      yield* database.query((db) => db.update(prices).set({ label, updatedAt: nowIso }).where(eq(prices.id, current.id)))
    }
    return
  }

  const available = current ? current.available : true
  for (const oldPrice of livePrices) {
    yield* database.query((db) =>
      db
        .update(prices)
        .set({ available: false, archivedAt: nowIso, updatedAt: nowIso })
        .where(eq(prices.id, oldPrice.id)),
    )
  }

  yield* database.query((db) =>
    db.insert(prices).values({
      id: crypto.randomUUID(),
      organizationId: organization.id,
      productId,
      variantId,
      label,
      amountMinor,
      currency: organization.currency,
      durationDays,
      available,
      createdAt: nowIso,
      updatedAt: nowIso,
    }),
  )
})

export const applyProductVariants = Effect.fn('Catalog.applyProductVariants')(function* (
  organization: OrganizationRow,
  productId: string,
  rawVariants: unknown,
  nowIso: string,
) {
  if (!Array.isArray(rawVariants) || rawVariants.length === 0) {
    return yield* apiError(422, 'validation_failed', 'Product is invalid.', {
      variants: ['must include at least one variant'],
    })
  }

  const database = yield* Database
  const existing = yield* database.query((db) =>
    db
      .select()
      .from(productVariants)
      .where(and(eq(productVariants.organizationId, organization.id), eq(productVariants.productId, productId))),
  )
  const existingById = new Map(existing.map((v) => [v.id, v]))

  const list = rawVariants as unknown[]
  for (let i = 0; i < list.length; i += 1) {
    const raw: unknown = list[i]
    if (!Predicate.isObject(raw)) {
      return yield* apiError(422, 'validation_failed', 'Product is invalid.', { variants: ['must be objects'] })
    }
    const item = raw as Record<string, unknown>
    const rawId = Predicate.isString(item.id) && item.id.trim() ? item.id.trim() : null
    const name = Predicate.isString(item.name) && item.name.trim() ? item.name.trim() : null

    let variantId: string
    if (rawId) {
      const found = existingById.get(rawId)
      if (!found) return yield* apiError(404, 'not_found', 'The record was not found.')
      variantId = found.id
      const position = i
      yield* database.query((db) =>
        db.update(productVariants).set({ name, position, updatedAt: nowIso }).where(eq(productVariants.id, variantId)),
      )
    } else {
      variantId = crypto.randomUUID()
      const position = i
      yield* database.query((db) =>
        db.insert(productVariants).values({
          id: variantId,
          organizationId: organization.id,
          productId,
          name,
          position,
          createdAt: nowIso,
          updatedAt: nowIso,
        }),
      )
    }

    if ('benefits' in item) {
      const normalized = yield* normalizeBenefits(organization.id, item.benefits)
      yield* replaceVariantBenefits(organization.id, productId, variantId, normalized, nowIso)
    }

    if (Predicate.isObject(item.price) && !Array.isArray(item.price)) {
      yield* setVariantPrice(organization, productId, variantId, item.price as Record<string, unknown>, nowIso)
    }
  }
})
