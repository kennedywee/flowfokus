import { and, eq, isNull } from 'drizzle-orm'
import { Effect, Predicate } from 'effect'
import { Database } from '../db/client.ts'
import { locations, prices, productBenefits, productVariants, programs } from '../db/schema.ts'
import type { OrganizationRow } from '../env.ts'
import { apiError } from '../http/errors.ts'

const MAX_BENEFITS = 10
export const MAX_DURATION_DAYS = 3660

interface NormalizedBenefit {
  kind: 'gym_access' | 'program_access'
  name: string
  usageLimit: number | null
  locationId: string | null
  programIds: string[]
  programKind: 'group_class' | 'event' | 'appointment' | null
}

export const normalizeBenefits = Effect.fn('Catalog.normalizeBenefits')(function* (
  organizationId: string,
  rawList: unknown,
) {
  if (!Array.isArray(rawList) || rawList.length === 0) {
    return yield* apiError(422, 'validation_failed', 'Product is invalid.', {
      benefits: ['must include at least one benefit'],
    })
  }
  if (rawList.length > MAX_BENEFITS) {
    return yield* apiError(422, 'validation_failed', 'Product is invalid.', {
      benefits: [`can include at most ${MAX_BENEFITS} benefits`],
    })
  }

  const database = yield* Database
  const [orgLocations, orgPrograms] = yield* Effect.all(
    [
      database.query((db) =>
        db.select({ id: locations.id }).from(locations).where(eq(locations.organizationId, organizationId)),
      ),
      database.query((db) =>
        db.select({ id: programs.id }).from(programs).where(eq(programs.organizationId, organizationId)),
      ),
    ],
    { concurrency: 'unbounded' },
  )
  const validLocations = new Set(orgLocations.map((l) => l.id))
  const validPrograms = new Set(orgPrograms.map((p) => p.id))

  const result: NormalizedBenefit[] = []
  for (const raw of rawList) {
    if (!Predicate.isObject(raw)) {
      return yield* apiError(422, 'validation_failed', 'Product is invalid.', { benefits: ['must be objects'] })
    }
    const item = raw as Record<string, unknown>
    const kind = item.kind === 'program_access' ? 'program_access' : 'gym_access'
    const name = Predicate.isString(item.name) ? item.name.trim() : ''
    if (!name) {
      return yield* apiError(422, 'validation_failed', 'Product is invalid.', { benefits: ["name can't be blank"] })
    }
    let usageLimit: number | null = null
    if (item.usage_limit !== undefined && item.usage_limit !== null && item.usage_limit !== '') {
      if (!Predicate.isNumber(item.usage_limit) || !Number.isInteger(item.usage_limit) || item.usage_limit <= 0) {
        return yield* apiError(422, 'validation_failed', 'Product is invalid.', {
          usage_limit: ['must be greater than 0'],
        })
      }
      usageLimit = item.usage_limit
    }
    const locationId =
      Predicate.isString(item.location_id) && item.location_id.trim() ? item.location_id.trim() : null
    if (locationId && !validLocations.has(locationId)) {
      return yield* apiError(422, 'validation_failed', 'Product is invalid.', { location_id: ['was not found'] })
    }

    const rawProgramIds =
      kind === 'program_access' && Array.isArray(item.program_ids)
        ? [...new Set(item.program_ids.filter((id): id is string => Predicate.isString(id) && id.trim() !== ''))]
        : []
    const rawProgramKind =
      kind === 'program_access' && Predicate.isString(item.program_kind) && item.program_kind.trim()
        ? item.program_kind.trim()
        : null

    if (rawProgramIds.some((id) => !validPrograms.has(id))) {
      return yield* apiError(422, 'validation_failed', 'Product is invalid.', { program_ids: ['were not found'] })
    }
    if (rawProgramIds.length > 0 && rawProgramKind !== null) {
      return yield* apiError(422, 'validation_failed', 'Product is invalid.', {
        program_kind: ['cannot be combined with selected programs'],
      })
    }
    let programKind: 'group_class' | 'event' | 'appointment' | null = null
    if (rawProgramKind !== null) {
      if (rawProgramKind !== 'group_class' && rawProgramKind !== 'event' && rawProgramKind !== 'appointment') {
        return yield* apiError(422, 'validation_failed', 'Product is invalid.', {
          program_kind: ['is not included in the list'],
        })
      }
      programKind = rawProgramKind
    }

    result.push({
      kind,
      name,
      usageLimit,
      locationId,
      programIds: rawProgramIds,
      programKind,
    })
  }
  return result
})

export const replaceVariantBenefits = Effect.fn('Catalog.replaceVariantBenefits')(function* (
  organizationId: string,
  productId: string,
  variantId: string,
  benefits: NormalizedBenefit[],
  nowIso: string,
) {
  const database = yield* Database
  yield* database.query((db) =>
    db
      .delete(productBenefits)
      .where(and(eq(productBenefits.organizationId, organizationId), eq(productBenefits.variantId, variantId))),
  )
  for (const b of benefits) {
    yield* database.query((db) =>
      db.insert(productBenefits).values({
        id: crypto.randomUUID(),
        organizationId,
        productId,
        variantId,
        locationId: b.locationId,
        kind: b.kind,
        name: b.name,
        usageLimit: b.usageLimit,
        programIds: JSON.stringify(b.programIds),
        programKind: b.programKind,
        createdAt: nowIso,
        updatedAt: nowIso,
      }),
    )
  }
})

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
