import { and, asc, eq, gte, inArray, isNull, lt } from 'drizzle-orm'
import { Effect } from 'effect'
import { Database } from '../../db/client.ts'
import {
  bookings,
  locations,
  occurrences,
  prices,
  productBenefits,
  products,
  productVariants,
  programs,
} from '../../db/schema.ts'
import { loadProgramHostsMap } from '../../domain/bookings/index.ts'
import { fillingBookingCondition } from '../../domain/queries.ts'
import { OFFER_KINDS } from './shared.ts'

export const loadPublicScheduleData = Effect.fn('Public.loadScheduleData')(function* (
  organizationId: string,
  fromIso: string,
  toIso: string,
  nowIso: string,
) {
  const database = yield* Database
  const publishedOfferMatch = and(
    eq(products.organizationId, organizationId),
    eq(products.published, true),
    inArray(products.kind, [...OFFER_KINDS]),
  )

  const [
    orgLocations,
    publishedPrograms,
    offerProducts,
    hostsByProgram,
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
          .where(eq(locations.organizationId, organizationId)),
      ),
      database.query((db) =>
        db
          .select()
          .from(programs)
          .where(and(eq(programs.organizationId, organizationId), eq(programs.published, true)))
          .orderBy(asc(programs.name), asc(programs.id)),
      ),
      database.query((db) =>
        db.select().from(products).where(publishedOfferMatch).orderBy(asc(products.position), asc(products.name)),
      ),
      loadProgramHostsMap(organizationId),
      database.query((db) =>
        db
          .select({ programId: products.programId, price: prices })
          .from(prices)
          .innerJoin(
            productVariants,
            and(
              eq(productVariants.id, prices.variantId),
              eq(productVariants.organizationId, organizationId),
              isNull(productVariants.archivedAt),
            ),
          )
          .innerJoin(
            products,
            and(
              eq(products.id, prices.productId),
              eq(products.organizationId, organizationId),
              eq(products.kind, 'ticket'),
            ),
          )
          .innerJoin(
            programs,
            and(
              eq(programs.id, products.programId),
              eq(programs.organizationId, organizationId),
              eq(programs.published, true),
            ),
          )
          .where(and(eq(prices.organizationId, organizationId), eq(prices.available, true), isNull(prices.archivedAt)))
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
              eq(programs.organizationId, organizationId),
              eq(programs.published, true),
            ),
          )
          .where(
            and(
              eq(occurrences.organizationId, organizationId),
              isNull(occurrences.hostId),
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
              eq(occurrences.organizationId, organizationId),
              gte(occurrences.startsAt, fromIso),
              lt(occurrences.startsAt, toIso),
            ),
          )
          .innerJoin(
            programs,
            and(
              eq(programs.id, occurrences.programId),
              eq(programs.organizationId, organizationId),
              eq(programs.published, true),
            ),
          )
          .where(fillingBookingCondition(organizationId, nowIso)),
      ),
      database.query((db) =>
        db
          .select({ variant: productVariants })
          .from(productVariants)
          .innerJoin(
            products,
            and(eq(products.id, productVariants.productId), eq(products.organizationId, organizationId)),
          )
          .where(
            and(
              eq(productVariants.organizationId, organizationId),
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
            and(eq(products.id, productBenefits.productId), eq(products.organizationId, organizationId)),
          )
          .where(and(eq(productBenefits.organizationId, organizationId), publishedOfferMatch)),
      ),
      database.query((db) =>
        db
          .select({ variantId: prices.variantId })
          .from(prices)
          .innerJoin(products, and(eq(products.id, prices.productId), eq(products.organizationId, organizationId)))
          .where(
            and(
              eq(prices.organizationId, organizationId),
              eq(prices.available, true),
              isNull(prices.archivedAt),
              publishedOfferMatch,
            ),
          ),
      ),
    ],
  )

  return {
    orgLocations,
    publishedPrograms,
    offerProducts,
    hostsByProgram,
    ticketPriceRows,
    scheduleOccurrenceRows,
    fillingBookingRows,
    offerVariantRows,
    offerBenefitRows,
    offerPriceRows,
  }
})
