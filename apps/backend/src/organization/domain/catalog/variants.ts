import { and, eq, inArray, isNull } from 'drizzle-orm'
import { Effect, Predicate } from 'effect'
import { type BatchWrites, Database } from '../../db/client.ts'
import { prices, productVariants } from '../../db/schema.ts'
import type { OrganizationRow } from '../../../directory/schema.ts'
import { apiError } from '../../../http/errors.ts'
import { normalizeBenefits, variantBenefitStatements } from './benefits.ts'

export const MAX_DURATION_DAYS = 3660
const MAX_VARIANTS = 10

function variantNameProblem(names: (string | null)[]): string | null {
  if (names.length > MAX_VARIANTS) return `can include at most ${MAX_VARIANTS} variants`
  if (names.length > 1 && names.includes(null)) return 'each need a name when a product has more than one'
  const present = names.flatMap((name) => (name === null ? [] : [name.toLowerCase()]))
  return new Set(present).size < present.length ? 'need different names' : null
}

const planVariantPrice = Effect.fn('Catalog.planVariantPrice')(function* (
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
    const relabel = Predicate.isString(rawPrice.label) && rawPrice.label.trim() && rawPrice.label.trim() !== current.label
    const writes: BatchWrites = (db) =>
      relabel ? [db.update(prices).set({ label, updatedAt: nowIso }).where(eq(prices.id, current.id))] : []
    return writes
  }

  const available = current ? current.available : true
  const writes: BatchWrites = (db) => [
    ...livePrices.map((oldPrice) =>
      db
        .update(prices)
        .set({ available: false, archivedAt: nowIso, updatedAt: nowIso })
        .where(eq(prices.id, oldPrice.id)),
    ),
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
  ]
  return writes
})

export const planProductVariants = Effect.fn('Catalog.planProductVariants')(function* (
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
      .where(
        and(
          eq(productVariants.organizationId, organization.id),
          eq(productVariants.productId, productId),
          isNull(productVariants.archivedAt),
        ),
      ),
  )
  const existingById = new Map(existing.map((v) => [v.id, v]))

  const names = new Map(existing.map((v) => [v.id, v.name]))
  const listed = new Set<string>()
  const plans: BatchWrites[] = []
  const list = rawVariants as unknown[]
  for (let position = 0; position < list.length; position += 1) {
    const raw: unknown = list[position]
    if (!Predicate.isObject(raw)) {
      return yield* apiError(422, 'validation_failed', 'Product is invalid.', { variants: ['must be objects'] })
    }
    const item = raw as Record<string, unknown>
    const rawId = Predicate.isString(item.id) && item.id.trim() ? item.id.trim() : null
    const found = rawId ? existingById.get(rawId) : undefined
    if (rawId && !found) return yield* apiError(404, 'not_found', 'The record was not found.')
    if (found && listed.has(found.id)) {
      return yield* apiError(422, 'validation_failed', 'Product is invalid.', { variants: ['cannot list a variant twice'] })
    }
    if (found) listed.add(found.id)
    const variantId = found?.id ?? crypto.randomUUID()
    const sentName = Predicate.isString(item.name) && item.name.trim() ? item.name.trim() : null
    const name = found && !('name' in item) ? found.name : sentName
    names.set(variantId, name)
    plans.push((db) => [
      found
        ? db.update(productVariants).set({ name, position, updatedAt: nowIso }).where(eq(productVariants.id, variantId))
        : db.insert(productVariants).values({
            id: variantId,
            organizationId: organization.id,
            productId,
            name,
            position,
            createdAt: nowIso,
            updatedAt: nowIso,
          }),
    ])

    if (!found || 'benefits' in item) {
      const normalized = yield* normalizeBenefits(organization.id, item.benefits)
      plans.push((db) => variantBenefitStatements(db, organization.id, productId, variantId, normalized, nowIso))
    }

    if (Predicate.isObject(item.price) && !Array.isArray(item.price)) {
      plans.push(yield* planVariantPrice(organization, productId, variantId, item.price as Record<string, unknown>, nowIso))
    }
  }

  const problem = variantNameProblem([...names.values()])
  if (problem) return yield* apiError(422, 'validation_failed', 'Product is invalid.', { variants: [problem] })

  // WHY: Live names are unique and rows change one at a time, so swapping two names would collide midway.
  const renamed = existing.filter((v) => names.get(v.id) !== v.name).map((v) => v.id)
  const writes: BatchWrites = (db) => [
    ...(renamed.length > 0
      ? [db.update(productVariants).set({ name: null }).where(inArray(productVariants.id, renamed))]
      : []),
    ...plans.flatMap((plan) => plan(db)),
  ]
  return writes
})
