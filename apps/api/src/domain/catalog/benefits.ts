import { and, eq } from 'drizzle-orm'
import { Effect, Predicate } from 'effect'
import { Database } from '../../db/client.ts'
import { type BenefitKind, locations, productBenefits, type ProgramKind, programs } from '../../db/schema.ts'
import { apiError } from '../../http/errors.ts'

const MAX_BENEFITS = 10

export interface NormalizedBenefit {
  kind: BenefitKind
  name: string
  usageLimit: number | null
  locationId: string | null
  programIds: string[]
  programKind: ProgramKind | null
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
    let programKind: ProgramKind | null = null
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
        programIds: b.programIds,
        programKind: b.programKind,
        createdAt: nowIso,
        updatedAt: nowIso,
      }),
    )
  }
})
