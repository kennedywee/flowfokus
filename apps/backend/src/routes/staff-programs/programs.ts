import type { Schemas } from '@flowfokus/api'
import { and, asc, eq, gt, isNull } from 'drizzle-orm'
import { DateTime, Effect, Predicate } from 'effect'
import { Hono } from 'hono'
import { Database } from '../../db/client.ts'
import { locations, occurrences, programs } from '../../db/schema.ts'
import { loadProgramHostsMap, loadTicketPricesForProgram } from '../../domain/bookings/index.ts'
import { requireProgramById } from '../../domain/queries.ts'
import type { AppContext } from '../../env.ts'
import { getStaffOrganization, requirePermission } from '../../http/auth.ts'
import { apiError } from '../../http/errors.ts'
import {
  assertSameFingerprint,
  readJsonObject,
  requestFingerprint,
  replayOnKeyCollision,
  requireIdempotencyKey,
} from '../../http/idempotency.ts'
import { effectHandler } from '../../http/runtime.ts'
import { loadProgramDetail, parseProgramKind, planProgramHosts } from './shared.ts'

export const staffProgramCrudRoutes = new Hono<AppContext>()

staffProgramCrudRoutes.get(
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
          kind: program.kind,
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

staffProgramCrudRoutes.get(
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

staffProgramCrudRoutes.post(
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
      const kind = parseProgramKind(body.kind)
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
      const hostWrites = yield* planProgramHosts(organization.id, programId, body.host_ids, nowIso)
      yield* database.batch((db) => [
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
        ...hostWrites(db),
      ])

      const detail = yield* loadProgramDetail(organization, programId, now)
      return c.json({ data: detail }, 201)
    }).pipe(replayOnKeyCollision),
  ),
)

staffProgramCrudRoutes.patch(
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
      const hostWrites = yield* planProgramHosts(organization.id, program.id, body.host_ids, nowIso)
      yield* database.batch((db) => [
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
        ...hostWrites(db),
      ])

      const detail = yield* loadProgramDetail(organization, program.id, now)
      return c.json({ data: detail })
    }),
  ),
)
