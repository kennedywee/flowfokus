import type { Schemas } from '@flowfokus/api'
import { and, asc, eq, gte, isNull, lt, or } from 'drizzle-orm'
import { DateTime, Effect } from 'effect'
import { Hono } from 'hono'
import { Database } from '../../db/client.ts'
import { bookings, occurrences, programs } from '../../db/schema.ts'
import { loadReservedSpots } from '../../domain/availability/index.ts'
import { loadSessionHosts } from '../../domain/bookings/index.ts'
import { fillingBookingCondition } from '../../domain/queries.ts'
import { requirePermission } from '../../auth.ts'
import { apiError } from '../../../http/errors.ts'
import { readJsonObject } from '../../../http/idempotency.ts'
import { dayRangeInTimeZone } from '../../../http/time.ts'
import { loadProgramDetail, scheduleOccurrences } from '../../domain/programs/index.ts'
import { type AppContext, effectHandler } from '../../runtime.ts'

const DEFAULT_OCCURRENCE_DAYS = 14
const MAX_OCCURRENCE_DAYS = 62
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/

export const staffProgramScheduleRoutes = new Hono<AppContext>()

staffProgramScheduleRoutes.post(
  '/programs/:program_id/occurrences',
  requirePermission('programs:manage'),
  effectHandler((c) =>
    Effect.gen(function* () {
      const { organization } = c.env.caller
      const programId = c.req.param('program_id')
      const body = yield* readJsonObject(c)
      const now = yield* DateTime.now
      yield* scheduleOccurrences(organization, programId, body, now)
      return c.json({ data: yield* loadProgramDetail(organization, programId, now) }, 201)
    }),
  ),
)

staffProgramScheduleRoutes.get(
  '/occurrences',
  requirePermission('programs:read'),
  effectHandler((c) =>
    Effect.gen(function* () {
      const database = yield* Database
      const organization = c.env.caller.organization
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

      const [occRows, hostsOf, reserved, fillingBookings] = yield* Effect.all(
        [
          database.query((db) =>
            db
              .select({ occurrence: occurrences, program: programs })
              .from(occurrences)
              .innerJoin(programs, and(eq(programs.id, occurrences.programId), eq(programs.organizationId, organization.id)))
              .where(
                and(
                  eq(occurrences.organizationId, organization.id),
                  or(isNull(occurrences.hostId), isNull(occurrences.cancelledAt)),
                  gte(occurrences.startsAt, fromIso),
                  lt(occurrences.startsAt, toIso),
                ),
              )
              .orderBy(asc(occurrences.startsAt), asc(occurrences.id)),
          ),
          loadSessionHosts(organization.id),
          loadReservedSpots(organization.id),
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
      )

      const takenByOcc = new Map<string, number>()
      for (const row of fillingBookings) {
        takenByOcc.set(row.occurrenceId, (takenByOcc.get(row.occurrenceId) ?? 0) + 1)
      }

      const data: Schemas['ScheduleEntry'][] = occRows.map(({ occurrence, program }) => {
        const taken = takenByOcc.get(occurrence.id) ?? 0
        const spotsLeft = Math.max(occurrence.capacity - taken - (reserved.get(occurrence.id) ?? 0), 0)
        const hosts = hostsOf(occurrence)
        return {
          from_open_time: occurrence.hostId !== null,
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
            kind: program.kind,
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
