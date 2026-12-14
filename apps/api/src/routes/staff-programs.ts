import type { Schemas } from '@flowfokus/api'
import { and, asc, eq, gt, gte, isNull, lt, or } from 'drizzle-orm'
import { DateTime, Effect, Predicate } from 'effect'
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
} from '../db/schema.ts'
import type { AppContext, OrganizationRow } from '../env.ts'
import { getActor, getStaffOrganization, requirePermission, requireStaff } from '../http/auth.ts'
import { apiError } from '../http/errors.ts'
import {
  assertSameFingerprint,
  readJsonObject,
  requestFingerprint,
  requireIdempotencyKey,
} from '../http/idempotency.ts'
import { effectHandler } from '../http/runtime.ts'
import { dayRangeInTimeZone, localDateTimeToUtc } from '../http/time.ts'
import {
  cancelOccurrenceRecord,
  getMemberRightsForOccurrence,
  loadMemberById,
  loadOccurrenceRoster,
  loadProgramHostsMap,
  loadTicketPricesForProgram,
  releaseExpiredHoldForMember,
} from '../domain/bookings.ts'
import { benefitScopeCoversProgram, fillingBookingCondition, requireProgramById } from '../domain/queries.ts'
import {
  serializeBookings,
  serializePrice,
  toProductKind,
  toProgramKind,
} from '../domain/serializers.ts'

const MAX_WEEKS = 26
const MAX_HOSTS = 20
const DEFAULT_OCCURRENCE_DAYS = 14
const MAX_OCCURRENCE_DAYS = 62
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/
const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/

const loadProgramDetail = Effect.fn('Programs.loadProgramDetail')(function* (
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
    kind: toProgramKind(match.program.kind) ?? 'group_class',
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
      .map((p) => ({ id: p.id, name: p.name, kind: toProductKind(p.kind) })),
  }
  return detail
})

const replaceProgramHosts = Effect.fn('Programs.replaceProgramHosts')(function* (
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

export const staffProgramRoutes = new Hono<AppContext>()

staffProgramRoutes.use('*', requireStaff)

staffProgramRoutes.get(
  '/programs',
  requirePermission('programs:read'),
  effectHandler((c) =>
    Effect.gen(function* () {
      const database = yield* Database
      const organization = yield* getStaffOrganization(c)
      const nowIso = DateTime.formatIso(yield* DateTime.now)

      const [orgPrograms, hostsMap, upcomingOccurrences] = yield* Effect.all(
        [
          database.query((db) =>
            db
              .select()
              .from(programs)
              .where(eq(programs.organizationId, organization.id))
              .orderBy(asc(programs.name), asc(programs.id)),
          ),
          loadProgramHostsMap(organization.id),
          database.query((db) =>
            db
              .select({ programId: occurrences.programId })
              .from(occurrences)
              .where(
                and(
                  eq(occurrences.organizationId, organization.id),
                  isNull(occurrences.cancelledAt),
                  gt(occurrences.endsAt, nowIso),
                ),
              ),
          ),
        ],
        { concurrency: 'unbounded' },
      )

      const upcomingCount = new Map<string, number>()
      for (const occ of upcomingOccurrences) {
        upcomingCount.set(occ.programId, (upcomingCount.get(occ.programId) ?? 0) + 1)
      }

      const data: Schemas['ProgramListItem'][] = orgPrograms.map((program) => {
        const hosts = hostsMap.get(program.id) ?? []
        return {
          id: program.id,
          name: program.name,
          description: program.description,
          kind: toProgramKind(program.kind) ?? 'group_class',
          location_id: program.locationId,
          capacity: program.capacity,
          duration_minutes: program.durationMinutes,
          host_name: hosts.length > 0 ? hosts.map((h) => h.name).join(', ') : null,
          hosts,
          published: program.published,
          created_at: program.createdAt,
          upcoming_count: upcomingCount.get(program.id) ?? 0,
        }
      })

      return c.json({ data })
    }),
  ),
)

staffProgramRoutes.get(
  '/programs/:id',
  requirePermission('programs:read'),
  effectHandler((c) =>
    Effect.gen(function* () {
      const organization = yield* getStaffOrganization(c)
      const now = yield* DateTime.now
      const detail = yield* loadProgramDetail(organization, c.req.param('id'), now)
      return c.json({ data: detail })
    }),
  ),
)

staffProgramRoutes.post(
  '/programs',
  requirePermission('programs:manage'),
  effectHandler((c) =>
    Effect.gen(function* () {
      const database = yield* Database
      const organization = yield* getStaffOrganization(c)
      const idempotencyKey = yield* requireIdempotencyKey(c)
      const body = yield* readJsonObject(c)
      const fp = yield* requestFingerprint(body)
      const now = yield* DateTime.now

      const existing = yield* database.query((db) =>
        db
          .select()
          .from(programs)
          .where(and(eq(programs.organizationId, organization.id), eq(programs.idempotencyKey, idempotencyKey)))
          .limit(1),
      )
      if (existing[0]) {
        yield* assertSameFingerprint(existing[0].requestFingerprint, fp)
        const detail = yield* loadProgramDetail(organization, existing[0].id, now)
        return c.json({ data: detail }, 200)
      }

      const name = Predicate.isString(body.name) ? body.name.trim().replace(/\s+/g, ' ') : ''
      const description =
        Predicate.isString(body.description) && body.description.trim() ? body.description.trim() : null
      const kind = toProgramKind(Predicate.isString(body.kind) ? body.kind : null)
      const locationId = Predicate.isString(body.location_id) ? body.location_id.trim() : ''
      const capacity = body.capacity
      const durationMinutes = body.duration_minutes
      const published = body.published === true

      const errors: Record<string, string[]> = {}
      if (!name) errors.name = ["can't be blank"]
      if (!kind) errors.kind = ['is not included in the list']
      if (!Predicate.isNumber(capacity) || !Number.isInteger(capacity) || capacity <= 0 || capacity > 10_000) {
        errors.capacity = ['must be between 1 and 10000']
      }
      if (
        !Predicate.isNumber(durationMinutes) ||
        !Number.isInteger(durationMinutes) ||
        durationMinutes <= 0 ||
        durationMinutes > 1440
      ) {
        errors.duration_minutes = ['must be between 1 and 1440']
      }
      if (published) {
        errors.published = ['needs a ticket on sale first']
      }

      const locRows = locationId
        ? yield* database.query((db) =>
            db
              .select({ id: locations.id })
              .from(locations)
              .where(and(eq(locations.organizationId, organization.id), eq(locations.id, locationId)))
              .limit(1),
          )
        : []
      if (!locRows[0]) errors.location_id = ['was not found']

      if (Object.keys(errors).length > 0) {
        return yield* apiError(422, 'validation_failed', 'Program is invalid.', errors)
      }

      const programId = crypto.randomUUID()
      const nowIso = DateTime.formatIso(now)
      const validKind = kind!
      const validCapacity = capacity as number
      const validDuration = durationMinutes as number
      yield* database.query((db) =>
        db.insert(programs).values({
          id: programId,
          organizationId: organization.id,
          locationId,
          name,
          description,
          kind: validKind,
          capacity: validCapacity,
          durationMinutes: validDuration,
          published: false,
          idempotencyKey,
          requestFingerprint: fp,
          createdAt: nowIso,
          updatedAt: nowIso,
        }),
      )

      if ('host_ids' in body) {
        yield* replaceProgramHosts(organization.id, programId, body.host_ids, nowIso)
      }

      const detail = yield* loadProgramDetail(organization, programId, now)
      return c.json({ data: detail }, 201)
    }),
  ),
)

staffProgramRoutes.patch(
  '/programs/:id',
  requirePermission('programs:manage'),
  effectHandler((c) =>
    Effect.gen(function* () {
      const database = yield* Database
      const organization = yield* getStaffOrganization(c)
      const program = yield* requireProgramById(organization.id, c.req.param('id'))

      const body = yield* readJsonObject(c)
      const name =
        'name' in body ? (Predicate.isString(body.name) ? body.name.trim().replace(/\s+/g, ' ') : '') : program.name
      const description =
        'description' in body
          ? Predicate.isString(body.description) && body.description.trim()
            ? body.description.trim()
            : null
          : program.description
      const locationId =
        'location_id' in body
          ? Predicate.isString(body.location_id)
            ? body.location_id.trim()
            : ''
          : program.locationId
      const capacity = 'capacity' in body ? body.capacity : program.capacity
      const durationMinutes = 'duration_minutes' in body ? body.duration_minutes : program.durationMinutes
      const published = 'published' in body ? Boolean(body.published) : program.published

      const errors: Record<string, string[]> = {}
      if (!name) errors.name = ["can't be blank"]
      if (!Predicate.isNumber(capacity) || !Number.isInteger(capacity) || capacity <= 0 || capacity > 10_000) {
        errors.capacity = ['must be between 1 and 10000']
      }
      if (
        !Predicate.isNumber(durationMinutes) ||
        !Number.isInteger(durationMinutes) ||
        durationMinutes <= 0 ||
        durationMinutes > 1440
      ) {
        errors.duration_minutes = ['must be between 1 and 1440']
      }
      if (locationId !== program.locationId) {
        const locRows = yield* database.query((db) =>
          db
            .select({ id: locations.id })
            .from(locations)
            .where(and(eq(locations.organizationId, organization.id), eq(locations.id, locationId)))
            .limit(1),
        )
        if (!locRows[0]) errors.location_id = ['was not found']
      }
      if (published && !program.published) {
        const ticketPrices = yield* loadTicketPricesForProgram(organization.id, program.id)
        if (ticketPrices.length === 0) {
          errors.published = ['needs a ticket on sale first']
        }
      }
      if (Object.keys(errors).length > 0) {
        return yield* apiError(422, 'validation_failed', 'Program is invalid.', errors)
      }

      const now = yield* DateTime.now
      const nowIso = DateTime.formatIso(now)
      const validCapacity = capacity as number
      const validDuration = durationMinutes as number
      yield* database.query((db) =>
        db
          .update(programs)
          .set({
            name,
            description,
            locationId,
            capacity: validCapacity,
            durationMinutes: validDuration,
            published,
            updatedAt: nowIso,
          })
          .where(eq(programs.id, program.id)),
      )

      if ('host_ids' in body) {
        yield* replaceProgramHosts(organization.id, program.id, body.host_ids, nowIso)
      }

      const detail = yield* loadProgramDetail(organization, program.id, now)
      return c.json({ data: detail })
    }),
  ),
)

staffProgramRoutes.post(
  '/programs/:program_id/tickets',
  requirePermission('programs:manage'),
  effectHandler((c) =>
    Effect.gen(function* () {
      const database = yield* Database
      const organization = yield* getStaffOrganization(c)
      const idempotencyKey = yield* requireIdempotencyKey(c)
      const body = yield* readJsonObject(c)
      const now = yield* DateTime.now
      const program = yield* requireProgramById(organization.id, c.req.param('program_id'))

      const label = Predicate.isString(body.label) ? body.label.trim() : ''
      const amountMinor = body.amount_minor
      const fp = yield* requestFingerprint({ program_id: program.id, label, amount_minor: amountMinor })

      const existing = yield* database.query((db) =>
        db
          .select()
          .from(prices)
          .where(and(eq(prices.organizationId, organization.id), eq(prices.idempotencyKey, idempotencyKey)))
          .limit(1),
      )
      if (existing[0]) {
        yield* assertSameFingerprint(existing[0].requestFingerprint, fp)
        const detail = yield* loadProgramDetail(organization, program.id, now)
        return c.json({ data: detail }, 200)
      }

      const errors: Record<string, string[]> = {}
      if (!label) errors.label = ["can't be blank"]
      if (!Predicate.isNumber(amountMinor) || !Number.isInteger(amountMinor) || amountMinor < 0) {
        errors.amount_minor = ['must be greater than or equal to 0']
      }
      if (Object.keys(errors).length > 0) {
        return yield* apiError(422, 'validation_failed', 'Price is invalid.', errors)
      }

      const nowIso = DateTime.formatIso(now)
      const ticketProductRows = yield* database.query((db) =>
        db
          .select()
          .from(products)
          .where(
            and(
              eq(products.organizationId, organization.id),
              eq(products.kind, 'ticket'),
              eq(products.programId, program.id),
            ),
          )
          .limit(1),
      )

      let productId: string
      let variantId: string
      if (ticketProductRows[0]) {
        productId = ticketProductRows[0].id
        const vRows = yield* database.query((db) =>
          db
            .select()
            .from(productVariants)
            .where(and(eq(productVariants.organizationId, organization.id), eq(productVariants.productId, productId))),
        )
        variantId = (vRows.find((v) => v.archivedAt === null) ?? vRows[0])!.id
      } else {
        productId = crypto.randomUUID()
        variantId = crypto.randomUUID()
        const resolvedProductId = productId
        const resolvedVariantId = variantId
        yield* database.query((db) =>
          db.insert(products).values({
            id: resolvedProductId,
            organizationId: organization.id,
            name: `${program.name} ticket`,
            description: `Entry to one ${program.kind.replace('_', ' ')} of ${program.name}.`,
            kind: 'ticket',
            published: true,
            position: 0,
            programId: program.id,
            createdAt: nowIso,
            updatedAt: nowIso,
          }),
        )
        yield* database.query((db) =>
          db.insert(productVariants).values({
            id: resolvedVariantId,
            organizationId: organization.id,
            productId: resolvedProductId,
            name: null,
            position: 0,
            createdAt: nowIso,
            updatedAt: nowIso,
          }),
        )
        yield* database.query((db) =>
          db.insert(productBenefits).values({
            id: crypto.randomUUID(),
            organizationId: organization.id,
            productId: resolvedProductId,
            variantId: resolvedVariantId,
            locationId: program.locationId,
            kind: 'program_access',
            name: `Entry to ${program.name}`,
            usageLimit: 1,
            programIds: JSON.stringify([program.id]),
            programKind: null,
            createdAt: nowIso,
            updatedAt: nowIso,
          }),
        )
      }

      const validAmount = amountMinor as number
      yield* database.query((db) =>
        db.insert(prices).values({
          id: crypto.randomUUID(),
          organizationId: organization.id,
          productId,
          variantId,
          label,
          amountMinor: validAmount,
          currency: organization.currency,
          durationDays: null,
          available: true,
          idempotencyKey,
          requestFingerprint: fp,
          createdAt: nowIso,
          updatedAt: nowIso,
        }),
      )

      const detail = yield* loadProgramDetail(organization, program.id, now)
      return c.json({ data: detail }, 201)
    }),
  ),
)

staffProgramRoutes.post(
  '/programs/:program_id/occurrences',
  requirePermission('programs:manage'),
  effectHandler((c) =>
    Effect.gen(function* () {
      const database = yield* Database
      const organization = yield* getStaffOrganization(c)
      const body = yield* readJsonObject(c)
      const program = yield* requireProgramById(organization.id, c.req.param('program_id'))

      const dateMatch = Predicate.isString(body.date) ? DATE_RE.exec(body.date.trim()) : null
      if (!dateMatch) return yield* apiError(422, 'schedule_invalid', 'date must be YYYY-MM-DD')

      const timeMatch = Predicate.isString(body.time) ? TIME_RE.exec(body.time.trim()) : null
      if (!timeMatch) return yield* apiError(422, 'schedule_invalid', 'time must be HH:MM')

      const weeks = body.weeks === undefined ? 1 : body.weeks
      if (!Predicate.isNumber(weeks) || !Number.isInteger(weeks) || weeks < 1 || weeks > MAX_WEEKS) {
        return yield* apiError(422, 'schedule_invalid', `weeks must be between 1 and ${MAX_WEEKS}`)
      }

      const startYear = Number.parseInt(dateMatch[1]!, 10)
      const startMonth = Number.parseInt(dateMatch[2]!, 10)
      const startDay = Number.parseInt(dateMatch[3]!, 10)
      const hour = Number.parseInt(timeMatch[1]!, 10)
      const minute = Number.parseInt(timeMatch[2]!, 10)

      const startCalendar = DateTime.makeUnsafe({ year: startYear, month: startMonth, day: startDay })
      const startParts = DateTime.toPartsUtc(startCalendar)
      if (startParts.year !== startYear || startParts.month !== startMonth || startParts.day !== startDay) {
        return yield* apiError(422, 'schedule_invalid', 'date must be YYYY-MM-DD')
      }

      let weekdays: number[]
      if (body.weekdays === undefined || body.weekdays === null) {
        weekdays = [startParts.weekDay]
      } else if (Array.isArray(body.weekdays)) {
        const parsed = body.weekdays.filter(
          (d): d is number => Predicate.isNumber(d) && Number.isInteger(d) && d >= 0 && d <= 6,
        )
        if (parsed.length === 0 || parsed.length !== body.weekdays.length || new Set(parsed).size !== parsed.length) {
          return yield* apiError(422, 'schedule_invalid', 'weekdays must be 0 to 6, each once')
        }
        weekdays = parsed
      } else {
        return yield* apiError(422, 'schedule_invalid', 'weekdays must be 0 to 6, each once')
      }

      const weekdaySet = new Set(weekdays)
      const now = yield* DateTime.now
      const nowIso = DateTime.formatIso(now)

      for (let offset = 0; offset < weeks * 7; offset += 1) {
        const day = DateTime.add(startCalendar, { days: offset })
        const dayParts = DateTime.toPartsUtc(day)
        if (!weekdaySet.has(dayParts.weekDay)) continue
        const startsAt = localDateTimeToUtc(
          dayParts.year,
          dayParts.month,
          dayParts.day,
          hour,
          minute,
          organization.timezone,
        )
        const startsIso = DateTime.formatIso(startsAt)
        const endsIso = DateTime.formatIso(DateTime.add(startsAt, { minutes: program.durationMinutes }))

        yield* database.query((db) =>
          db
            .insert(occurrences)
            .values({
              id: crypto.randomUUID(),
              organizationId: organization.id,
              programId: program.id,
              startsAt: startsIso,
              endsAt: endsIso,
              capacity: program.capacity,
              createdAt: nowIso,
              updatedAt: nowIso,
            })
            .onConflictDoNothing(),
        )
      }

      const detail = yield* loadProgramDetail(organization, program.id, now)
      return c.json({ data: detail }, 201)
    }),
  ),
)

staffProgramRoutes.get(
  '/occurrences',
  requirePermission('programs:read'),
  effectHandler((c) =>
    Effect.gen(function* () {
      const database = yield* Database
      const organization = yield* getStaffOrganization(c)
      const now = yield* DateTime.now
      const nowIso = DateTime.formatIso(now)

      const daysRaw = c.req.query('days')
      let days = DEFAULT_OCCURRENCE_DAYS
      if (daysRaw !== undefined && daysRaw !== '') {
        if (!/^\d+$/.test(daysRaw)) {
          return yield* apiError(400, 'bad_request', `days must be between 1 and ${MAX_OCCURRENCE_DAYS}`)
        }
        days = Number.parseInt(daysRaw, 10)
        if (days < 1 || days > MAX_OCCURRENCE_DAYS) {
          return yield* apiError(400, 'bad_request', `days must be between 1 and ${MAX_OCCURRENCE_DAYS}`)
        }
      }

      let from: DateTime.Utc
      let to: DateTime.Utc
      const fromRaw = c.req.query('from')
      if (fromRaw !== undefined && fromRaw !== '') {
        const match = DATE_RE.exec(fromRaw.trim())
        if (!match) return yield* apiError(400, 'bad_request', 'from must be YYYY-MM-DD')
        const y = Number.parseInt(match[1]!, 10)
        const m = Number.parseInt(match[2]!, 10)
        const d = Number.parseInt(match[3]!, 10)
        const startZoned = DateTime.makeZonedUnsafe(
          { year: y, month: m, day: d, hour: 0, minute: 0, second: 0, millisecond: 0 },
          { timeZone: organization.timezone, adjustForTimeZone: true },
        )
        from = DateTime.toUtc(startZoned)
        to = DateTime.toUtc(DateTime.add(startZoned, { days }))
      } else {
        const range = dayRangeInTimeZone(now, organization.timezone, days)
        from = range.from
        to = range.to
      }

      const fromIso = DateTime.formatIso(from)
      const toIso = DateTime.formatIso(to)

      const [occRows, hostsMap, fillingBookings] = yield* Effect.all(
        [
          database.query((db) =>
            db
              .select({ occurrence: occurrences, program: programs })
              .from(occurrences)
              .innerJoin(programs, and(eq(programs.id, occurrences.programId), eq(programs.organizationId, organization.id)))
              .where(
                and(
                  eq(occurrences.organizationId, organization.id),
                  gte(occurrences.startsAt, fromIso),
                  lt(occurrences.startsAt, toIso),
                ),
              )
              .orderBy(asc(occurrences.startsAt), asc(occurrences.id)),
          ),
          loadProgramHostsMap(organization.id),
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
              .where(fillingBookingCondition(organization.id, nowIso)),
          ),
        ],
        { concurrency: 'unbounded' },
      )

      const takenByOcc = new Map<string, number>()
      for (const row of fillingBookings) {
        takenByOcc.set(row.occurrenceId, (takenByOcc.get(row.occurrenceId) ?? 0) + 1)
      }

      const data: Schemas['ScheduleEntry'][] = occRows.map(({ occurrence, program }) => {
        const taken = takenByOcc.get(occurrence.id) ?? 0
        const spotsLeft = Math.max(occurrence.capacity - taken, 0)
        const hosts = hostsMap.get(program.id) ?? []
        return {
          id: occurrence.id,
          program_id: occurrence.programId,
          starts_at: occurrence.startsAt,
          ends_at: occurrence.endsAt,
          capacity: occurrence.capacity,
          spots_taken: taken,
          spots_left: spotsLeft,
          bookable: occurrence.cancelledAt === null && occurrence.startsAt > nowIso && spotsLeft > 0,
          cancelled_at: occurrence.cancelledAt,
          cancel_reason: occurrence.cancelReason,
          program: {
            id: program.id,
            name: program.name,
            kind: toProgramKind(program.kind) ?? 'group_class',
            location_id: program.locationId,
            host_name: hosts.length > 0 ? hosts.map((h) => h.name).join(', ') : null,
            hosts,
            published: program.published,
          },
        }
      })

      return c.json({ data })
    }),
  ),
)

staffProgramRoutes.get(
  '/occurrences/:id',
  requirePermission('programs:read'),
  effectHandler((c) =>
    Effect.gen(function* () {
      const organization = yield* getStaffOrganization(c)
      const nowIso = DateTime.formatIso(yield* DateTime.now)
      const roster = yield* loadOccurrenceRoster(organization.id, c.req.param('id'), nowIso)
      return c.json({ data: roster })
    }),
  ),
)

staffProgramRoutes.post(
  '/occurrences/:id/cancel',
  requirePermission('programs:manage'),
  effectHandler((c) =>
    Effect.gen(function* () {
      const database = yield* Database
      const organization = yield* getStaffOrganization(c)
      const actor = yield* getActor(c)
      const body = yield* readJsonObject(c)
      const reason = Predicate.isString(body.reason) ? body.reason : ''
      const occurrenceId = c.req.param('id')

      const rows = yield* database.query((db) =>
        db
          .select()
          .from(occurrences)
          .where(and(eq(occurrences.organizationId, organization.id), eq(occurrences.id, occurrenceId)))
          .limit(1),
      )
      const occurrence = rows[0]
      if (!occurrence) return yield* apiError(404, 'not_found', 'The record was not found.')

      const nowIso = DateTime.formatIso(yield* DateTime.now)
      yield* cancelOccurrenceRecord(organization.id, occurrence, actor.id, reason, nowIso)
      const roster = yield* loadOccurrenceRoster(organization.id, occurrence.id, nowIso)
      return c.json({ data: roster })
    }),
  ),
)

staffProgramRoutes.get(
  '/occurrences/:id/options',
  requirePermission('programs:read'),
  effectHandler((c) =>
    Effect.gen(function* () {
      const database = yield* Database
      const organization = yield* getStaffOrganization(c)
      const occurrenceId = c.req.param('id')
      const memberId = c.req.query('member_id')?.trim() ?? ''
      if (!memberId) return yield* apiError(400, 'bad_request', 'member_id is required.')

      const occRows = yield* database.query((db) =>
        db
          .select({ occurrence: occurrences, program: programs })
          .from(occurrences)
          .innerJoin(programs, and(eq(programs.id, occurrences.programId), eq(programs.organizationId, organization.id)))
          .where(and(eq(occurrences.organizationId, organization.id), eq(occurrences.id, occurrenceId)))
          .limit(1),
      )
      const match = occRows[0]
      if (!match) return yield* apiError(404, 'not_found', 'The record was not found.')

      const member = yield* loadMemberById(organization.id, memberId)
      const nowIso = DateTime.formatIso(yield* DateTime.now)
      const currentBookingRow = yield* releaseExpiredHoldForMember(organization.id, occurrenceId, member.id, nowIso)

      const [rights, ticketPrices, occBookings] = yield* Effect.all(
        [
          getMemberRightsForOccurrence(organization.id, member.id, match.occurrence, match.program, nowIso),
          loadTicketPricesForProgram(organization.id, match.program.id),
          database.query((db) =>
            db
              .select({ id: bookings.id })
              .from(bookings)
              .where(and(fillingBookingCondition(organization.id, nowIso), eq(bookings.occurrenceId, occurrenceId))),
          ),
        ],
        { concurrency: 'unbounded' },
      )

      const taken = occBookings.length
      const spotsLeft = Math.max(match.occurrence.capacity - taken, 0)
      const serializedCurrent = currentBookingRow
        ? ((yield* serializeBookings(organization.id, [currentBookingRow], nowIso)).member[0] ?? null)
        : null

      const data: Schemas['StaffBookingOptions'] = {
        occurrence: {
          id: match.occurrence.id,
          program_id: match.occurrence.programId,
          starts_at: match.occurrence.startsAt,
          ends_at: match.occurrence.endsAt,
          capacity: match.occurrence.capacity,
          spots_taken: taken,
          spots_left: spotsLeft,
          bookable: match.occurrence.cancelledAt === null && match.occurrence.startsAt > nowIso && spotsLeft > 0,
          cancelled_at: match.occurrence.cancelledAt,
          cancel_reason: match.occurrence.cancelReason,
        },
        member: { id: member.id, name: member.name, email: member.email },
        rights,
        ticket_prices: ticketPrices,
        booking: serializedCurrent,
      }
      return c.json({ data })
    }),
  ),
)
