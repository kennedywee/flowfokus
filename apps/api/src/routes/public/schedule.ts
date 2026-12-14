import type { Schemas } from '@flowfokus/api'
import { DateTime, Effect } from 'effect'
import { Hono } from 'hono'
import type { ProductBenefitRow, ProductVariantRow } from '../../db/schema.ts'
import { benefitScopeCoversProgram } from '../../domain/queries.ts'
import type { AppContext } from '../../env.ts'
import { apiError } from '../../http/errors.ts'
import { getOrganization } from '../../http/organization.ts'
import { effectHandler } from '../../http/runtime.ts'
import { dayRangeInTimeZone } from '../../http/time.ts'
import { loadPublicScheduleData } from './schedule-data.ts'
import { formatUserName, serializePrice } from './shared.ts'

const DEFAULT_DAYS = 14
const MAX_DAYS = 31

export const publicScheduleRoutes = new Hono<AppContext>()

publicScheduleRoutes.get(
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

      const organization = yield* getOrganization(c.get('organization'))
      const now = yield* DateTime.now
      const nowIso = DateTime.formatIso(now)
      const { from, to } = dayRangeInTimeZone(now, organization.timezone, days)
      const fromIso = DateTime.formatIso(from)
      const toIso = DateTime.formatIso(to)

      const {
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
      } = yield* loadPublicScheduleData(organization.id, fromIso, toIso, nowIso)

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
      const benefitsByOfferVariant = new Map<string, ProductBenefitRow[]>()
      for (const { benefit } of offerBenefitRows) {
        const list = benefitsByOfferVariant.get(benefit.variantId) ?? []
        list.push(benefit)
        benefitsByOfferVariant.set(benefit.variantId, list)
      }
      const offerVariantsByProduct = new Map<string, ProductVariantRow[]>()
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
          kind: program.kind,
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
        data: { programs: serializedPrograms, occurrences: serializedOccurrences },
      }
      return c.json(response)
    }),
  ),
)
