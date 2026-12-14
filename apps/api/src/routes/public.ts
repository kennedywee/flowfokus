import type { Schemas } from '@flowfokus/api'
import { and, asc, eq, gte, inArray, isNull, lt } from 'drizzle-orm'
import { DateTime, Effect } from 'effect'
import { Hono } from 'hono'
import { Database } from '../db/client.ts'
import {
  bookings,
  locations,
  occurrences,
  organizationMemberships,
  prices,
  productBenefits,
  products,
  productVariants,
  programHosts,
  programs,
  users,
} from '../db/schema.ts'
import { ApiEnv, type AppContext, isOnlinePaymentsEnabled } from '../env.ts'
import { benefitScopeCoversProgram, fillingBookingCondition } from '../domain/queries.ts'
import { parseStringArray, toBenefitKind, toProductKind, toProgramKind } from '../domain/serializers.ts'
import { apiError } from '../http/errors.ts'
import { getOrganization, requirePublicOrganization } from '../http/organization.ts'
import { effectHandler } from '../http/runtime.ts'
import { dayRangeInTimeZone } from '../http/time.ts'

const DEFAULT_DAYS = 14
const MAX_DAYS = 31
const OFFER_KINDS = ['membership', 'pass'] as const

type BenefitRow = typeof productBenefits.$inferSelect
type PriceRow = typeof prices.$inferSelect

function serializeBenefit(
  benefit: BenefitRow,
  locationNames: Map<string, string>,
  programNames: Map<string, string>,
): Schemas['PublicBenefit'] {
  const ids = parseStringArray(benefit.programIds)
  return {
    kind: toBenefitKind(benefit.kind),
    name: benefit.name,
    usage_limit: benefit.usageLimit,
    location_name: benefit.locationId ? (locationNames.get(benefit.locationId) ?? null) : null,
    program_kind: toProgramKind(benefit.programKind),
    program_names: ids.flatMap((id) => {
      const name = programNames.get(id)
      return name ? [name] : []
    }),
  }
}

function serializePrice(price: PriceRow): Schemas['PublicPrice'] {
  return {
    id: price.id,
    variant_id: price.variantId,
    label: price.label,
    amount_minor: price.amountMinor,
    currency: price.currency,
    duration_days: price.durationDays,
  }
}

function formatUserName(firstName: string | null, lastName: string | null, email: string): string {
  const full = [firstName, lastName].filter((part): part is string => Boolean(part && part.trim())).join(' ')
  return full || email
}

export const publicRoutes = new Hono<AppContext>()

publicRoutes.use('*', requirePublicOrganization)

publicRoutes.get(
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

publicRoutes.get(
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

      const benefitsByVariant = new Map<string, BenefitRow[]>()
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

      const variantsByProduct = new Map<string, (typeof productVariants.$inferSelect)[]>()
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
          kind: toProductKind(product.kind),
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

publicRoutes.get(
  '/schedule',
  effectHandler((c) =>
    Effect.gen(function* () {
      const daysRaw = c.req.query('days')
      let days = DEFAULT_DAYS
      if (daysRaw !== undefined && daysRaw !== '') {
        if (!/^\d+$/.test(daysRaw)) {
          return yield* apiError(400, 'bad_request', `days must be between 1 and ${MAX_DAYS}`)
        }
        days = Number.parseInt(daysRaw, 10)
        if (days < 1 || days > MAX_DAYS) {
          return yield* apiError(400, 'bad_request', `days must be between 1 and ${MAX_DAYS}`)
        }
      }

      const database = yield* Database
      const organization = yield* getOrganization(c.get('organization'))
      const now = yield* DateTime.now
      const nowIso = DateTime.formatIso(now)
      const { from, to } = dayRangeInTimeZone(now, organization.timezone, days)
      const fromIso = DateTime.formatIso(from)
      const toIso = DateTime.formatIso(to)

      const publishedOfferMatch = and(
        eq(products.organizationId, organization.id),
        eq(products.published, true),
        inArray(products.kind, [...OFFER_KINDS]),
      )

      const [
        orgLocations,
        publishedPrograms,
        offerProducts,
        hostRows,
        ticketPriceRows,
        scheduleOccurrenceRows,
        fillingBookingRows,
        offerVariantRows,
        offerBenefitRows,
        offerPriceRows,
      ] = yield* Effect.all(
        [
          database.query((db) =>
            db
              .select({ id: locations.id, name: locations.name })
              .from(locations)
              .where(eq(locations.organizationId, organization.id)),
          ),
          database.query((db) =>
            db
              .select()
              .from(programs)
              .where(and(eq(programs.organizationId, organization.id), eq(programs.published, true)))
              .orderBy(asc(programs.name), asc(programs.id)),
          ),
          database.query((db) =>
            db.select().from(products).where(publishedOfferMatch).orderBy(asc(products.position), asc(products.name)),
          ),
          database.query((db) =>
            db
              .select({
                programId: programHosts.programId,
                firstName: users.firstName,
                lastName: users.lastName,
                email: users.email,
              })
              .from(programHosts)
              .innerJoin(
                programs,
                and(
                  eq(programs.id, programHosts.programId),
                  eq(programs.organizationId, organization.id),
                  eq(programs.published, true),
                ),
              )
              .innerJoin(
                organizationMemberships,
                and(
                  eq(organizationMemberships.id, programHosts.organizationMembershipId),
                  eq(organizationMemberships.organizationId, organization.id),
                ),
              )
              .innerJoin(users, eq(users.id, organizationMemberships.userId))
              .where(eq(programHosts.organizationId, organization.id))
              .orderBy(asc(programHosts.position), asc(programHosts.createdAt)),
          ),
          database.query((db) =>
            db
              .select({ programId: products.programId, price: prices })
              .from(prices)
              .innerJoin(
                productVariants,
                and(
                  eq(productVariants.id, prices.variantId),
                  eq(productVariants.organizationId, organization.id),
                  isNull(productVariants.archivedAt),
                ),
              )
              .innerJoin(
                products,
                and(
                  eq(products.id, prices.productId),
                  eq(products.organizationId, organization.id),
                  eq(products.kind, 'ticket'),
                ),
              )
              .innerJoin(
                programs,
                and(
                  eq(programs.id, products.programId),
                  eq(programs.organizationId, organization.id),
                  eq(programs.published, true),
                ),
              )
              .where(
                and(eq(prices.organizationId, organization.id), eq(prices.available, true), isNull(prices.archivedAt)),
              )
              .orderBy(asc(prices.amountMinor), asc(prices.createdAt)),
          ),
          database.query((db) =>
            db
              .select({ occurrence: occurrences })
              .from(occurrences)
              .innerJoin(
                programs,
                and(
                  eq(programs.id, occurrences.programId),
                  eq(programs.organizationId, organization.id),
                  eq(programs.published, true),
                ),
              )
              .where(
                and(
                  eq(occurrences.organizationId, organization.id),
                  gte(occurrences.startsAt, fromIso),
                  lt(occurrences.startsAt, toIso),
                ),
              )
              .orderBy(asc(occurrences.startsAt), asc(occurrences.id)),
          ),
          database.query((db) =>
            db
              .select({ occurrenceId: bookings.occurrenceId })
              .from(bookings)
              .innerJoin(
                occurrences,
                and(
                  eq(occurrences.id, bookings.occurrenceId),
                  eq(occurrences.organizationId, organization.id),
                  gte(occurrences.startsAt, fromIso),
                  lt(occurrences.startsAt, toIso),
                ),
              )
              .innerJoin(
                programs,
                and(
                  eq(programs.id, occurrences.programId),
                  eq(programs.organizationId, organization.id),
                  eq(programs.published, true),
                ),
              )
              .where(fillingBookingCondition(organization.id, nowIso)),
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
              ),
          ),
          database.query((db) =>
            db
              .select({ benefit: productBenefits })
              .from(productBenefits)
              .innerJoin(
                products,
                and(eq(products.id, productBenefits.productId), eq(products.organizationId, organization.id)),
              )
              .where(and(eq(productBenefits.organizationId, organization.id), publishedOfferMatch)),
          ),
          database.query((db) =>
            db
              .select({ variantId: prices.variantId })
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
              ),
          ),
        ],
        { concurrency: 'unbounded' },
      )

      const locationNames = new Map(orgLocations.map((row) => [row.id, row.name]))

      if (publishedPrograms.length === 0) {
        const empty: Schemas['PublicScheduleResponse'] = { data: { programs: [], occurrences: [] } }
        return c.json(empty)
      }

      const hostsByProgram = new Map<string, string[]>()
      for (const row of hostRows) {
        const list = hostsByProgram.get(row.programId) ?? []
        list.push(formatUserName(row.firstName, row.lastName, row.email))
        hostsByProgram.set(row.programId, list)
      }

      const ticketPricesByProgram = new Map<string, Schemas['PublicPrice'][]>()
      for (const { programId, price } of ticketPriceRows) {
        if (!programId) continue
        const list = ticketPricesByProgram.get(programId) ?? []
        list.push(serializePrice(price))
        ticketPricesByProgram.set(programId, list)
      }

      const sellableOfferVariantIds = new Set(offerPriceRows.map((row) => row.variantId))
      const benefitsByOfferVariant = new Map<string, BenefitRow[]>()
      for (const { benefit } of offerBenefitRows) {
        const list = benefitsByOfferVariant.get(benefit.variantId) ?? []
        list.push(benefit)
        benefitsByOfferVariant.set(benefit.variantId, list)
      }
      const offerVariantsByProduct = new Map<string, (typeof productVariants.$inferSelect)[]>()
      for (const { variant } of offerVariantRows) {
        const list = offerVariantsByProduct.get(variant.productId) ?? []
        list.push(variant)
        offerVariantsByProduct.set(variant.productId, list)
      }

      const takenByOccurrence = new Map<string, number>()
      for (const row of fillingBookingRows) {
        takenByOccurrence.set(row.occurrenceId, (takenByOccurrence.get(row.occurrenceId) ?? 0) + 1)
      }

      const serializedPrograms: Schemas['PublicScheduleProgram'][] = publishedPrograms.map((program) => {
        const hosts = hostsByProgram.get(program.id) ?? []
        const acceptedBy = offerProducts
          .filter((offer) =>
            (offerVariantsByProduct.get(offer.id) ?? []).some(
              (variant) =>
                sellableOfferVariantIds.has(variant.id) &&
                (benefitsByOfferVariant.get(variant.id) ?? []).some((benefit) =>
                  benefitScopeCoversProgram(benefit, program),
                ),
            ),
          )
          .map((offer) => offer.name)

        return {
          id: program.id,
          name: program.name,
          description: program.description,
          kind: toProgramKind(program.kind) ?? 'group_class',
          location_name: locationNames.get(program.locationId) ?? '',
          duration_minutes: program.durationMinutes,
          host_name: hosts.length > 0 ? hosts.join(', ') : null,
          ticket_prices: ticketPricesByProgram.get(program.id) ?? [],
          accepted_by: acceptedBy,
        }
      })

      const serializedOccurrences: Schemas['PublicOccurrence'][] = scheduleOccurrenceRows.map(({ occurrence }) => {
        const taken = takenByOccurrence.get(occurrence.id) ?? 0
        const spotsLeft = Math.max(occurrence.capacity - taken, 0)
        const cancelled = occurrence.cancelledAt !== null
        const started = occurrence.startsAt <= nowIso

        return {
          id: occurrence.id,
          program_id: occurrence.programId,
          starts_at: occurrence.startsAt,
          ends_at: occurrence.endsAt,
          capacity: occurrence.capacity,
          spots_left: spotsLeft,
          bookable: !cancelled && !started && spotsLeft > 0,
          cancelled,
        }
      })

      const response: Schemas['PublicScheduleResponse'] = {
        data: {
          programs: serializedPrograms,
          occurrences: serializedOccurrences,
        },
      }

      return c.json(response)
    }),
  ),
)
