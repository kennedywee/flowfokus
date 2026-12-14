import type { Schemas } from '@flowfokus/api'
import { and, asc, eq, gt, isNull, or } from 'drizzle-orm'
import { DateTime, Effect, Predicate } from 'effect'
import { Database } from '../../db/client.ts'
import {
  bookings,
  locations,
  occurrences,
  organizationMemberships,
  prices,
  productBenefits,
  products,
  programHosts,
  type ProgramKind,
  programs,
} from '../../db/schema.ts'
import { loadProgramHostsMap } from '../../domain/bookings/index.ts'
import { benefitScopeCoversProgram, fillingBookingCondition } from '../../domain/queries.ts'
import { serializePrice } from '../../domain/serializers/index.ts'
import type { OrganizationRow } from '../../env.ts'
import { apiError } from '../../http/errors.ts'
import { dayRangeInTimeZone } from '../../http/time.ts'

const MAX_HOSTS = 20

export function parseProgramKind(kind: unknown): ProgramKind | null {
  if (kind === 'group_class' || kind === 'event' || kind === 'appointment') return kind
  return null
}

export const loadProgramDetail = Effect.fn('Programs.loadProgramDetail')(function* (
  organization: OrganizationRow,
  programId: string,
  now: DateTime.Utc,
) {
  const database = yield* Database
  const rows = yield* database.query((db) =>
    db
      .select({ program: programs, location: locations })
      .from(programs)
      .innerJoin(locations, and(eq(locations.id, programs.locationId), eq(locations.organizationId, organization.id)))
      .where(and(eq(programs.organizationId, organization.id), eq(programs.id, programId)))
      .limit(1),
  )
  const match = rows[0]
  if (!match) return yield* apiError(404, 'not_found', 'The record was not found.')

  const nowIso = DateTime.formatIso(now)
  const { from } = dayRangeInTimeZone(now, organization.timezone, 1)
  const todayStartIso = DateTime.formatIso(from)

  const [hostsMap, upcomingOccurrences, ticketProducts, offerProducts, offerBenefits, fillingBookings] =
    yield* Effect.all(
      [
        loadProgramHostsMap(organization.id),
        database.query((db) =>
          db
            .select()
            .from(occurrences)
            .where(
              and(
                eq(occurrences.organizationId, organization.id),
                eq(occurrences.programId, programId),
                gt(occurrences.endsAt, todayStartIso),
              ),
            )
            .orderBy(asc(occurrences.startsAt), asc(occurrences.id))
            .limit(200),
        ),
        database.query((db) =>
          db
            .select()
            .from(products)
            .where(
              and(
                eq(products.organizationId, organization.id),
                eq(products.kind, 'ticket'),
                eq(products.programId, programId),
              ),
            )
            .limit(1),
        ),
        database.query((db) =>
          db
            .select()
            .from(products)
            .where(
              and(
                eq(products.organizationId, organization.id),
                or(eq(products.kind, 'membership'), eq(products.kind, 'pass')),
              ),
            )
            .orderBy(asc(products.position), asc(products.name)),
        ),
        database.query((db) =>
          db
            .select()
            .from(productBenefits)
            .where(and(eq(productBenefits.organizationId, organization.id), eq(productBenefits.kind, 'program_access'))),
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
                eq(occurrences.programId, programId),
              ),
            )
            .where(fillingBookingCondition(organization.id, nowIso)),
        ),
      ],
      { concurrency: 'unbounded' },
    )

  const takenByOcc = new Map<string, number>()
  for (const b of fillingBookings) {
    takenByOcc.set(b.occurrenceId, (takenByOcc.get(b.occurrenceId) ?? 0) + 1)
  }

  let ticket: Schemas['ProgramDetail']['ticket'] = null
  const ticketProduct = ticketProducts[0]
  if (ticketProduct) {
    const ticketPrices = yield* database.query((db) =>
      db
        .select()
        .from(prices)
        .where(and(eq(prices.organizationId, organization.id), eq(prices.productId, ticketProduct.id)))
        .orderBy(asc(prices.amountMinor), asc(prices.createdAt)),
    )
    ticket = {
      product_id: ticketProduct.id,
      prices: ticketPrices.map(serializePrice),
    }
  }

  const acceptedProductIds = new Set<string>()
  for (const b of offerBenefits) {
    if (benefitScopeCoversProgram(b, match.program)) acceptedProductIds.add(b.productId)
  }

  const hosts = hostsMap.get(match.program.id) ?? []

  const detail: Schemas['ProgramDetail'] = {
    id: match.program.id,
    name: match.program.name,
    description: match.program.description,
    kind: match.program.kind,
    location_id: match.program.locationId,
    location_name: match.location.name,
    capacity: match.program.capacity,
    duration_minutes: match.program.durationMinutes,
    host_name: hosts.length > 0 ? hosts.map((h) => h.name).join(', ') : null,
    hosts,
    published: match.program.published,
    created_at: match.program.createdAt,
    occurrences: upcomingOccurrences.map((occ) => {
      const taken = takenByOcc.get(occ.id) ?? 0
      const spotsLeft = Math.max(occ.capacity - taken, 0)
      return {
        id: occ.id,
        program_id: occ.programId,
        starts_at: occ.startsAt,
        ends_at: occ.endsAt,
        capacity: occ.capacity,
        spots_taken: taken,
        spots_left: spotsLeft,
        bookable: occ.cancelledAt === null && occ.startsAt > nowIso && spotsLeft > 0,
        cancelled_at: occ.cancelledAt,
        cancel_reason: occ.cancelReason,
      }
    }),
    ticket,
    accepted_by: offerProducts
      .filter((p) => acceptedProductIds.has(p.id))
      .map((p) => ({ id: p.id, name: p.name, kind: p.kind })),
  }
  return detail
})

export const replaceProgramHosts = Effect.fn('Programs.replaceProgramHosts')(function* (
  organizationId: string,
  programId: string,
  rawHostIds: unknown,
  nowIso: string,
) {
  if (!Array.isArray(rawHostIds)) return
  const ids = [...new Set(rawHostIds.filter((id): id is string => Predicate.isString(id) && id.trim() !== ''))]
  if (ids.length > MAX_HOSTS) {
    return yield* apiError(422, 'validation_failed', 'Program is invalid.', {
      host_ids: [`can have at most ${MAX_HOSTS} hosts`],
    })
  }
  const database = yield* Database
  if (ids.length > 0) {
    const activeMemberships = yield* database.query((db) =>
      db
        .select({ id: organizationMemberships.id })
        .from(organizationMemberships)
        .where(
          and(
            eq(organizationMemberships.organizationId, organizationId),
            eq(organizationMemberships.status, 'active'),
            isNull(organizationMemberships.workosDeletedAt),
          ),
        ),
    )
    const valid = new Set(activeMemberships.map((m) => m.id))
    if (ids.some((id) => !valid.has(id))) {
      return yield* apiError(422, 'validation_failed', 'Program is invalid.', { host_ids: ['were not found'] })
    }
  }

  yield* database.query((db) =>
    db
      .delete(programHosts)
      .where(and(eq(programHosts.organizationId, organizationId), eq(programHosts.programId, programId))),
  )
  for (let i = 0; i < ids.length; i += 1) {
    const membershipId = ids[i]!
    const position = i
    yield* database.query((db) =>
      db.insert(programHosts).values({
        id: crypto.randomUUID(),
        organizationId,
        programId,
        organizationMembershipId: membershipId,
        position,
        createdAt: nowIso,
        updatedAt: nowIso,
      }),
    )
  }
})
