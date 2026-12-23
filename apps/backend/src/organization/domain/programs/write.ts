import { and, eq } from 'drizzle-orm'
import { DateTime, Effect, Predicate } from 'effect'
import { apiError } from '../../../http/errors.ts'
import { assertSameFingerprint, requestFingerprint } from '../../../http/idempotency.ts'
import { Database, transact } from '../../db/client.ts'
import { locations, type ProgramKind, programs } from '../../db/schema.ts'
import { loadTicketPricesForProgram } from '../bookings/index.ts'
import { requireProgramById } from '../queries.ts'
import { programHostStatements } from './hosts.ts'

const MAX_CAPACITY = 10_000
const MAX_DURATION_MINUTES = 1440

type RequestBody = Record<string, unknown>

const programName = (value: unknown) => (Predicate.isString(value) ? value.trim().replace(/\s+/g, ' ') : '')
const optionalText = (value: unknown) => (Predicate.isString(value) && value.trim() ? value.trim() : null)
const requiredText = (value: unknown) => (Predicate.isString(value) ? value.trim() : '')
const wholeNumberUpTo = (value: unknown, max: number) =>
  Predicate.isNumber(value) && Number.isInteger(value) && value > 0 && value <= max ? value : null

function parseProgramKind(kind: unknown): ProgramKind | null {
  return kind === 'group_class' || kind === 'event' || kind === 'appointment' ? kind : null
}

const locationExists = Effect.fnUntraced(function* (organizationId: string, locationId: string) {
  const database = yield* Database
  const rows = yield* database.query((db) =>
    db
      .select({ id: locations.id })
      .from(locations)
      .where(and(eq(locations.organizationId, organizationId), eq(locations.id, locationId)))
      .limit(1),
  )
  return rows.length > 0
})

export const createProgram = Effect.fn('Programs.createProgram')(function* (
  organizationId: string,
  idempotencyKey: string,
  body: RequestBody,
  hostIds: readonly string[] | null,
  now: DateTime.Utc,
) {
  const database = yield* Database
  const fingerprint = requestFingerprint(body)
  const [existing] = yield* database.query((db) =>
    db
      .select()
      .from(programs)
      .where(and(eq(programs.organizationId, organizationId), eq(programs.idempotencyKey, idempotencyKey)))
      .limit(1),
  )
  if (existing) {
    yield* assertSameFingerprint(existing.requestFingerprint, fingerprint)
    return { programId: existing.id, created: false }
  }

  const name = programName(body.name)
  const kind = parseProgramKind(body.kind)
  const locationId = requiredText(body.location_id)
  const capacity = wholeNumberUpTo(body.capacity, MAX_CAPACITY)
  const durationMinutes = wholeNumberUpTo(body.duration_minutes, MAX_DURATION_MINUTES)

  const errors: Record<string, string[]> = {}
  if (!name) errors.name = ["can't be blank"]
  if (!kind) errors.kind = ['is not included in the list']
  if (capacity === null) errors.capacity = [`must be between 1 and ${MAX_CAPACITY}`]
  if (durationMinutes === null) errors.duration_minutes = [`must be between 1 and ${MAX_DURATION_MINUTES}`]
  if (body.published === true) errors.published = ['needs a ticket on sale first']
  if (!(yield* locationExists(organizationId, locationId))) errors.location_id = ['was not found']
  if (!kind || capacity === null || durationMinutes === null || Object.keys(errors).length > 0) {
    return yield* apiError(422, 'validation_failed', 'Program is invalid.', errors)
  }

  const programId = crypto.randomUUID()
  const nowIso = DateTime.formatIso(now)
  yield* database.batch((db) => [
    db.insert(programs).values({
      id: programId,
      organizationId,
      locationId,
      name,
      description: optionalText(body.description),
      kind,
      capacity,
      durationMinutes,
      published: false,
      idempotencyKey,
      requestFingerprint: fingerprint,
      createdAt: nowIso,
      updatedAt: nowIso,
    }),
    ...programHostStatements(organizationId, programId, hostIds, nowIso)(db),
  ])
  return { programId, created: true }
}, transact)

export const updateProgram = Effect.fn('Programs.updateProgram')(function* (
  organizationId: string,
  programId: string,
  body: RequestBody,
  hostIds: readonly string[] | null,
  now: DateTime.Utc,
) {
  const database = yield* Database
  const program = yield* requireProgramById(organizationId, programId)
  const name = 'name' in body ? programName(body.name) : program.name
  const description = 'description' in body ? optionalText(body.description) : program.description
  const locationId = 'location_id' in body ? requiredText(body.location_id) : program.locationId
  const capacity = 'capacity' in body ? wholeNumberUpTo(body.capacity, MAX_CAPACITY) : program.capacity
  const durationMinutes =
    'duration_minutes' in body ? wholeNumberUpTo(body.duration_minutes, MAX_DURATION_MINUTES) : program.durationMinutes
  const published = 'published' in body ? Boolean(body.published) : program.published

  const errors: Record<string, string[]> = {}
  if (!name) errors.name = ["can't be blank"]
  if (capacity === null) errors.capacity = [`must be between 1 and ${MAX_CAPACITY}`]
  if (durationMinutes === null) errors.duration_minutes = [`must be between 1 and ${MAX_DURATION_MINUTES}`]
  if (locationId !== program.locationId && !(yield* locationExists(organizationId, locationId))) {
    errors.location_id = ['was not found']
  }
  if (published && !program.published) {
    const ticketPrices = yield* loadTicketPricesForProgram(organizationId, program.id)
    if (ticketPrices.length === 0) errors.published = ['needs a ticket on sale first']
  }
  if (capacity === null || durationMinutes === null || Object.keys(errors).length > 0) {
    return yield* apiError(422, 'validation_failed', 'Program is invalid.', errors)
  }

  const nowIso = DateTime.formatIso(now)
  yield* database.batch((db) => [
    db
      .update(programs)
      .set({ name, description, locationId, capacity, durationMinutes, published, updatedAt: nowIso })
      .where(eq(programs.id, program.id)),
    ...programHostStatements(organizationId, program.id, hostIds, nowIso)(db),
  ])
}, transact)
