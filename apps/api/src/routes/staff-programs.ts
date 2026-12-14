import type { Schemas } from '@flowfokus/api'
import { and, asc, eq, gt, gte, isNotNull, isNull, lt, or } from 'drizzle-orm'
import { Hono } from 'hono'
import type { AppDb } from '../db/client.ts'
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
import { ApiError } from '../http/errors.ts'
import {
  assertSameFingerprint,
  readJsonObject,
  requestFingerprint,
  requireIdempotencyKey,
} from '../http/idempotency.ts'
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
import {
  parseStringArray,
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

async function loadProgramDetail(
  db: AppDb,
  organization: OrganizationRow,
  programId: string,
  now: Date,
): Promise<Schemas['ProgramDetail']> {
  const rows = await db
    .select({ program: programs, location: locations })
    .from(programs)
    .innerJoin(locations, and(eq(locations.id, programs.locationId), eq(locations.organizationId, organization.id)))
    .where(and(eq(programs.organizationId, organization.id), eq(programs.id, programId)))
    .limit(1)
  const match = rows[0]
  if (!match) throw new ApiError(404, 'not_found', 'The record was not found.')

  const nowIso = now.toISOString()
  const { from } = dayRangeInTimeZone(now, organization.timezone, 1)
  const todayStartIso = from.toISOString()

  const [hostsMap, upcomingOccurrences, ticketProducts, offerProducts, offerBenefits, fillingBookings] =
    await Promise.all([
      loadProgramHostsMap(db, organization.id),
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
      db
        .select()
        .from(productBenefits)
        .where(and(eq(productBenefits.organizationId, organization.id), eq(productBenefits.kind, 'program_access'))),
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
        .where(
          and(
            eq(bookings.organizationId, organization.id),
            isNull(bookings.cancelledAt),
            or(isNotNull(bookings.confirmedAt), gt(bookings.heldUntil, nowIso)),
          ),
        ),
    ])

  const takenByOcc = new Map<string, number>()
  for (const b of fillingBookings) {
    takenByOcc.set(b.occurrenceId, (takenByOcc.get(b.occurrenceId) ?? 0) + 1)
  }

  let ticket: Schemas['ProgramDetail']['ticket'] = null
  if (ticketProducts[0]) {
    const ticketPrices = await db
      .select()
      .from(prices)
      .where(and(eq(prices.organizationId, organization.id), eq(prices.productId, ticketProducts[0].id)))
      .orderBy(asc(prices.amountMinor), asc(prices.createdAt))
    ticket = {
      product_id: ticketProducts[0].id,
      prices: ticketPrices.map(serializePrice),
    }
  }

  const acceptedProductIds = new Set<string>()
  for (const b of offerBenefits) {
    if (b.locationId !== null && b.locationId !== match.program.locationId) continue
    const ids = parseStringArray(b.programIds)
    const covers =
      ids.length > 0
        ? ids.includes(match.program.id)
        : b.programKind !== null
          ? b.programKind === match.program.kind
          : true
    if (covers) acceptedProductIds.add(b.productId)
  }

  const hosts = hostsMap.get(match.program.id) ?? []

  return {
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
}

async function replaceProgramHosts(
  db: AppDb,
  organizationId: string,
  programId: string,
  rawHostIds: unknown,
  nowIso: string,
): Promise<void> {
  if (!Array.isArray(rawHostIds)) return
  const ids = [...new Set(rawHostIds.filter((id): id is string => typeof id === 'string' && id.trim() !== ''))]
  if (ids.length > MAX_HOSTS) {
    throw new ApiError(422, 'validation_failed', 'Program is invalid.', {
      host_ids: [`can have at most ${MAX_HOSTS} hosts`],
    })
  }
  if (ids.length > 0) {
    const activeMemberships = await db
      .select({ id: organizationMemberships.id })
      .from(organizationMemberships)
      .where(
        and(
          eq(organizationMemberships.organizationId, organizationId),
          eq(organizationMemberships.status, 'active'),
          isNull(organizationMemberships.workosDeletedAt),
        ),
      )
    const valid = new Set(activeMemberships.map((m) => m.id))
    if (ids.some((id) => !valid.has(id))) {
      throw new ApiError(422, 'validation_failed', 'Program is invalid.', { host_ids: ['were not found'] })
    }
  }

  await db
    .delete(programHosts)
    .where(and(eq(programHosts.organizationId, organizationId), eq(programHosts.programId, programId)))
  for (let i = 0; i < ids.length; i += 1) {
    await db.insert(programHosts).values({
      id: crypto.randomUUID(),
      organizationId,
      programId,
      organizationMembershipId: ids[i]!,
      position: i,
      createdAt: nowIso,
      updatedAt: nowIso,
    })
  }
}

export const staffProgramRoutes = new Hono<AppContext>()

staffProgramRoutes.use('*', requireStaff)

staffProgramRoutes.get('/programs', requirePermission('programs:read'), async (c) => {
  const db = c.get('db')
  const organization = getStaffOrganization(c)
  const nowIso = c.get('now').toISOString()

  const [orgPrograms, hostsMap, upcomingOccurrences] = await Promise.all([
    db
      .select()
      .from(programs)
      .where(eq(programs.organizationId, organization.id))
      .orderBy(asc(programs.name), asc(programs.id)),
    loadProgramHostsMap(db, organization.id),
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
  ])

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
})

staffProgramRoutes.get('/programs/:id', requirePermission('programs:read'), async (c) => {
  const detail = await loadProgramDetail(
    c.get('db'),
    getStaffOrganization(c),
    c.req.param('id'),
    c.get('now'),
  )
  return c.json({ data: detail })
})

staffProgramRoutes.post('/programs', requirePermission('programs:manage'), async (c) => {
  const db = c.get('db')
  const organization = getStaffOrganization(c)
  const idempotencyKey = requireIdempotencyKey(c)
  const body = await readJsonObject(c)
  const fp = await requestFingerprint(body)

  const existing = await db
    .select()
    .from(programs)
    .where(and(eq(programs.organizationId, organization.id), eq(programs.idempotencyKey, idempotencyKey)))
    .limit(1)
  if (existing[0]) {
    assertSameFingerprint(existing[0].requestFingerprint, fp)
    const detail = await loadProgramDetail(db, organization, existing[0].id, c.get('now'))
    return c.json({ data: detail }, 200)
  }

  const name = typeof body.name === 'string' ? body.name.trim().replace(/\s+/g, ' ') : ''
  const description = typeof body.description === 'string' && body.description.trim() ? body.description.trim() : null
  const kind = toProgramKind(typeof body.kind === 'string' ? body.kind : null)
  const locationId = typeof body.location_id === 'string' ? body.location_id.trim() : ''
  const capacity = body.capacity
  const durationMinutes = body.duration_minutes
  const published = body.published === true

  const errors: Record<string, string[]> = {}
  if (!name) errors.name = ["can't be blank"]
  if (!kind) errors.kind = ['is not included in the list']
  if (typeof capacity !== 'number' || !Number.isInteger(capacity) || capacity <= 0 || capacity > 10_000) {
    errors.capacity = ['must be between 1 and 10000']
  }
  if (
    typeof durationMinutes !== 'number' ||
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
    ? await db
        .select({ id: locations.id })
        .from(locations)
        .where(and(eq(locations.organizationId, organization.id), eq(locations.id, locationId)))
        .limit(1)
    : []
  if (!locRows[0]) errors.location_id = ['was not found']

  if (Object.keys(errors).length > 0) {
    throw new ApiError(422, 'validation_failed', 'Program is invalid.', errors)
  }

  const programId = crypto.randomUUID()
  const nowIso = c.get('now').toISOString()
  await db.insert(programs).values({
    id: programId,
    organizationId: organization.id,
    locationId,
    name,
    description,
    kind: kind!,
    capacity: capacity as number,
    durationMinutes: durationMinutes as number,
    published: false,
    idempotencyKey,
    requestFingerprint: fp,
    createdAt: nowIso,
    updatedAt: nowIso,
  })

  if ('host_ids' in body) {
    await replaceProgramHosts(db, organization.id, programId, body.host_ids, nowIso)
  }

  const detail = await loadProgramDetail(db, organization, programId, c.get('now'))
  return c.json({ data: detail }, 201)
})

staffProgramRoutes.patch('/programs/:id', requirePermission('programs:manage'), async (c) => {
  const db = c.get('db')
  const organization = getStaffOrganization(c)
  const programId = c.req.param('id')

  const rows = await db
    .select()
    .from(programs)
    .where(and(eq(programs.organizationId, organization.id), eq(programs.id, programId)))
    .limit(1)
  const program = rows[0]
  if (!program) throw new ApiError(404, 'not_found', 'The record was not found.')

  const body = await readJsonObject(c)
  const name =
    'name' in body ? (typeof body.name === 'string' ? body.name.trim().replace(/\s+/g, ' ') : '') : program.name
  const description =
    'description' in body
      ? typeof body.description === 'string' && body.description.trim()
        ? body.description.trim()
        : null
      : program.description
  const locationId =
    'location_id' in body
      ? typeof body.location_id === 'string'
        ? body.location_id.trim()
        : ''
      : program.locationId
  const capacity = 'capacity' in body ? body.capacity : program.capacity
  const durationMinutes = 'duration_minutes' in body ? body.duration_minutes : program.durationMinutes
  const published = 'published' in body ? Boolean(body.published) : program.published

  const errors: Record<string, string[]> = {}
  if (!name) errors.name = ["can't be blank"]
  if (typeof capacity !== 'number' || !Number.isInteger(capacity) || capacity <= 0 || capacity > 10_000) {
    errors.capacity = ['must be between 1 and 10000']
  }
  if (
    typeof durationMinutes !== 'number' ||
    !Number.isInteger(durationMinutes) ||
    durationMinutes <= 0 ||
    durationMinutes > 1440
  ) {
    errors.duration_minutes = ['must be between 1 and 1440']
  }
  if (locationId !== program.locationId) {
    const locRows = await db
      .select({ id: locations.id })
      .from(locations)
      .where(and(eq(locations.organizationId, organization.id), eq(locations.id, locationId)))
      .limit(1)
    if (!locRows[0]) errors.location_id = ['was not found']
  }
  if (published && !program.published) {
    const ticketPrices = await loadTicketPricesForProgram(db, organization.id, program.id)
    if (ticketPrices.length === 0) {
      errors.published = ['needs a ticket on sale first']
    }
  }
  if (Object.keys(errors).length > 0) {
    throw new ApiError(422, 'validation_failed', 'Program is invalid.', errors)
  }

  const nowIso = c.get('now').toISOString()
  await db
    .update(programs)
    .set({
      name,
      description,
      locationId,
      capacity: capacity as number,
      durationMinutes: durationMinutes as number,
      published,
      updatedAt: nowIso,
    })
    .where(eq(programs.id, program.id))

  if ('host_ids' in body) {
    await replaceProgramHosts(db, organization.id, program.id, body.host_ids, nowIso)
  }

  const detail = await loadProgramDetail(db, organization, program.id, c.get('now'))
  return c.json({ data: detail })
})

staffProgramRoutes.post('/programs/:program_id/tickets', requirePermission('programs:manage'), async (c) => {
  const db = c.get('db')
  const organization = getStaffOrganization(c)
  const programId = c.req.param('program_id')
  const idempotencyKey = requireIdempotencyKey(c)
  const body = await readJsonObject(c)

  const programRows = await db
    .select()
    .from(programs)
    .where(and(eq(programs.organizationId, organization.id), eq(programs.id, programId)))
    .limit(1)
  const program = programRows[0]
  if (!program) throw new ApiError(404, 'not_found', 'The record was not found.')

  const label = typeof body.label === 'string' ? body.label.trim() : ''
  const amountMinor = body.amount_minor
  const fp = await requestFingerprint({ program_id: program.id, label, amount_minor: amountMinor })

  const existing = await db
    .select()
    .from(prices)
    .where(and(eq(prices.organizationId, organization.id), eq(prices.idempotencyKey, idempotencyKey)))
    .limit(1)
  if (existing[0]) {
    assertSameFingerprint(existing[0].requestFingerprint, fp)
    const detail = await loadProgramDetail(db, organization, program.id, c.get('now'))
    return c.json({ data: detail }, 200)
  }

  const errors: Record<string, string[]> = {}
  if (!label) errors.label = ["can't be blank"]
  if (typeof amountMinor !== 'number' || !Number.isInteger(amountMinor) || amountMinor < 0) {
    errors.amount_minor = ['must be greater than or equal to 0']
  }
  if (Object.keys(errors).length > 0) {
    throw new ApiError(422, 'validation_failed', 'Price is invalid.', errors)
  }

  const nowIso = c.get('now').toISOString()
  let ticketProductRows = await db
    .select()
    .from(products)
    .where(
      and(
        eq(products.organizationId, organization.id),
        eq(products.kind, 'ticket'),
        eq(products.programId, program.id),
      ),
    )
    .limit(1)

  let productId: string
  let variantId: string
  if (ticketProductRows[0]) {
    productId = ticketProductRows[0].id
    const vRows = await db
      .select()
      .from(productVariants)
      .where(and(eq(productVariants.organizationId, organization.id), eq(productVariants.productId, productId)))
    variantId = (vRows.find((v) => v.archivedAt === null) ?? vRows[0])!.id
  } else {
    productId = crypto.randomUUID()
    variantId = crypto.randomUUID()
    await db.insert(products).values({
      id: productId,
      organizationId: organization.id,
      name: `${program.name} ticket`,
      description: `Entry to one ${program.kind.replace('_', ' ')} of ${program.name}.`,
      kind: 'ticket',
      published: true,
      position: 0,
      programId: program.id,
      createdAt: nowIso,
      updatedAt: nowIso,
    })
    await db.insert(productVariants).values({
      id: variantId,
      organizationId: organization.id,
      productId,
      name: null,
      position: 0,
      createdAt: nowIso,
      updatedAt: nowIso,
    })
    await db.insert(productBenefits).values({
      id: crypto.randomUUID(),
      organizationId: organization.id,
      productId,
      variantId,
      locationId: program.locationId,
      kind: 'program_access',
      name: `Entry to ${program.name}`,
      usageLimit: 1,
      programIds: JSON.stringify([program.id]),
      programKind: null,
      createdAt: nowIso,
      updatedAt: nowIso,
    })
  }

  await db.insert(prices).values({
    id: crypto.randomUUID(),
    organizationId: organization.id,
    productId,
    variantId,
    label,
    amountMinor: amountMinor as number,
    currency: organization.currency,
    durationDays: null,
    available: true,
    idempotencyKey,
    requestFingerprint: fp,
    createdAt: nowIso,
    updatedAt: nowIso,
  })

  const detail = await loadProgramDetail(db, organization, program.id, c.get('now'))
  return c.json({ data: detail }, 201)
})

staffProgramRoutes.post('/programs/:program_id/occurrences', requirePermission('programs:manage'), async (c) => {
  const db = c.get('db')
  const organization = getStaffOrganization(c)
  const programId = c.req.param('program_id')
  const body = await readJsonObject(c)

  const programRows = await db
    .select()
    .from(programs)
    .where(and(eq(programs.organizationId, organization.id), eq(programs.id, programId)))
    .limit(1)
  const program = programRows[0]
  if (!program) throw new ApiError(404, 'not_found', 'The record was not found.')

  const dateMatch = typeof body.date === 'string' ? DATE_RE.exec(body.date.trim()) : null
  if (!dateMatch) throw new ApiError(422, 'schedule_invalid', 'date must be YYYY-MM-DD')

  const timeMatch = typeof body.time === 'string' ? TIME_RE.exec(body.time.trim()) : null
  if (!timeMatch) throw new ApiError(422, 'schedule_invalid', 'time must be HH:MM')

  const weeks = body.weeks === undefined ? 1 : body.weeks
  if (typeof weeks !== 'number' || !Number.isInteger(weeks) || weeks < 1 || weeks > MAX_WEEKS) {
    throw new ApiError(422, 'schedule_invalid', `weeks must be between 1 and ${MAX_WEEKS}`)
  }

  const startYear = Number.parseInt(dateMatch[1]!, 10)
  const startMonth = Number.parseInt(dateMatch[2]!, 10)
  const startDay = Number.parseInt(dateMatch[3]!, 10)
  const hour = Number.parseInt(timeMatch[1]!, 10)
  const minute = Number.parseInt(timeMatch[2]!, 10)

  const startCalendar = new Date(Date.UTC(startYear, startMonth - 1, startDay))
  if (
    startCalendar.getUTCFullYear() !== startYear ||
    startCalendar.getUTCMonth() !== startMonth - 1 ||
    startCalendar.getUTCDate() !== startDay
  ) {
    throw new ApiError(422, 'schedule_invalid', 'date must be YYYY-MM-DD')
  }

  let weekdays: number[]
  if (body.weekdays === undefined || body.weekdays === null) {
    weekdays = [startCalendar.getUTCDay()]
  } else if (Array.isArray(body.weekdays)) {
    const parsed = body.weekdays.filter(
      (d): d is number => typeof d === 'number' && Number.isInteger(d) && d >= 0 && d <= 6,
    )
    if (parsed.length === 0 || parsed.length !== body.weekdays.length || new Set(parsed).size !== parsed.length) {
      throw new ApiError(422, 'schedule_invalid', 'weekdays must be 0 to 6, each once')
    }
    weekdays = parsed
  } else {
    throw new ApiError(422, 'schedule_invalid', 'weekdays must be 0 to 6, each once')
  }

  const weekdaySet = new Set(weekdays)
  const nowIso = c.get('now').toISOString()

  for (let offset = 0; offset < weeks * 7; offset += 1) {
    const day = new Date(Date.UTC(startYear, startMonth - 1, startDay + offset))
    if (!weekdaySet.has(day.getUTCDay())) continue
    const startsAt = localDateTimeToUtc(
      day.getUTCFullYear(),
      day.getUTCMonth() + 1,
      day.getUTCDate(),
      hour,
      minute,
      organization.timezone,
    )
    const startsIso = startsAt.toISOString()
    const endsIso = new Date(startsAt.getTime() + program.durationMinutes * 60_000).toISOString()

    await db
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
      .onConflictDoNothing()
  }

  const detail = await loadProgramDetail(db, organization, program.id, c.get('now'))
  return c.json({ data: detail }, 201)
})

staffProgramRoutes.get('/occurrences', requirePermission('programs:read'), async (c) => {
  const db = c.get('db')
  const organization = getStaffOrganization(c)
  const now = c.get('now')
  const nowIso = now.toISOString()

  const daysRaw = c.req.query('days')
  let days = DEFAULT_OCCURRENCE_DAYS
  if (daysRaw !== undefined && daysRaw !== '') {
    if (!/^\d+$/.test(daysRaw)) {
      throw new ApiError(400, 'bad_request', `days must be between 1 and ${MAX_OCCURRENCE_DAYS}`)
    }
    days = Number.parseInt(daysRaw, 10)
    if (days < 1 || days > MAX_OCCURRENCE_DAYS) {
      throw new ApiError(400, 'bad_request', `days must be between 1 and ${MAX_OCCURRENCE_DAYS}`)
    }
  }

  let from: Date
  let to: Date
  const fromRaw = c.req.query('from')
  if (fromRaw !== undefined && fromRaw !== '') {
    const match = DATE_RE.exec(fromRaw.trim())
    if (!match) throw new ApiError(400, 'bad_request', 'from must be YYYY-MM-DD')
    const y = Number.parseInt(match[1]!, 10)
    const m = Number.parseInt(match[2]!, 10)
    const d = Number.parseInt(match[3]!, 10)
    from = localDateTimeToUtc(y, m, d, 0, 0, organization.timezone)
    const endDate = new Date(Date.UTC(y, m - 1, d + days))
    to = localDateTimeToUtc(
      endDate.getUTCFullYear(),
      endDate.getUTCMonth() + 1,
      endDate.getUTCDate(),
      0,
      0,
      organization.timezone,
    )
  } else {
    const range = dayRangeInTimeZone(now, organization.timezone, days)
    from = range.from
    to = range.to
  }

  const fromIso = from.toISOString()
  const toIso = to.toISOString()

  const [occRows, hostsMap, fillingBookings] = await Promise.all([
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
    loadProgramHostsMap(db, organization.id),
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
      .where(
        and(
          eq(bookings.organizationId, organization.id),
          isNull(bookings.cancelledAt),
          or(isNotNull(bookings.confirmedAt), gt(bookings.heldUntil, nowIso)),
        ),
      ),
  ])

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
})

staffProgramRoutes.get('/occurrences/:id', requirePermission('programs:read'), async (c) => {
  const roster = await loadOccurrenceRoster(
    c.get('db'),
    getStaffOrganization(c).id,
    c.req.param('id'),
    c.get('now').toISOString(),
  )
  return c.json({ data: roster })
})

staffProgramRoutes.post('/occurrences/:id/cancel', requirePermission('programs:manage'), async (c) => {
  const db = c.get('db')
  const organization = getStaffOrganization(c)
  const actor = getActor(c)
  const body = await readJsonObject(c)
  const reason = typeof body.reason === 'string' ? body.reason : ''
  const occurrenceId = c.req.param('id')

  const rows = await db
    .select()
    .from(occurrences)
    .where(and(eq(occurrences.organizationId, organization.id), eq(occurrences.id, occurrenceId)))
    .limit(1)
  const occurrence = rows[0]
  if (!occurrence) throw new ApiError(404, 'not_found', 'The record was not found.')

  const nowIso = c.get('now').toISOString()
  await cancelOccurrenceRecord(db, organization.id, occurrence, actor.id, reason, nowIso)
  const roster = await loadOccurrenceRoster(db, organization.id, occurrence.id, nowIso)
  return c.json({ data: roster })
})

staffProgramRoutes.get('/occurrences/:id/options', requirePermission('programs:read'), async (c) => {
  const db = c.get('db')
  const organization = getStaffOrganization(c)
  const occurrenceId = c.req.param('id')
  const memberId = c.req.query('member_id')?.trim() ?? ''
  if (!memberId) throw new ApiError(400, 'bad_request', 'member_id is required.')

  const occRows = await db
    .select({ occurrence: occurrences, program: programs })
    .from(occurrences)
    .innerJoin(programs, and(eq(programs.id, occurrences.programId), eq(programs.organizationId, organization.id)))
    .where(and(eq(occurrences.organizationId, organization.id), eq(occurrences.id, occurrenceId)))
    .limit(1)
  const match = occRows[0]
  if (!match) throw new ApiError(404, 'not_found', 'The record was not found.')

  const member = await loadMemberById(db, organization.id, memberId)
  const nowIso = c.get('now').toISOString()
  const currentBookingRow = await releaseExpiredHoldForMember(db, organization.id, occurrenceId, member.id, nowIso)

  const [rights, ticketPrices, occBookings] = await Promise.all([
    getMemberRightsForOccurrence(db, organization.id, member.id, match.occurrence, match.program, nowIso),
    loadTicketPricesForProgram(db, organization.id, match.program.id),
    db
      .select({ id: bookings.id })
      .from(bookings)
      .where(
        and(
          eq(bookings.organizationId, organization.id),
          eq(bookings.occurrenceId, occurrenceId),
          isNull(bookings.cancelledAt),
          or(isNotNull(bookings.confirmedAt), gt(bookings.heldUntil, nowIso)),
        ),
      ),
  ])

  const taken = occBookings.length
  const spotsLeft = Math.max(match.occurrence.capacity - taken, 0)
  const serializedCurrent = currentBookingRow
    ? (await serializeBookings(db, organization.id, [currentBookingRow], nowIso)).member[0] ?? null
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
})
