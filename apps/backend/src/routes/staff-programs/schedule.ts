import type { Schemas } from '@flowfokus/api'
import { and, asc, eq, gte, lt } from 'drizzle-orm'
import { DateTime, Effect, Predicate } from 'effect'
import { Hono } from 'hono'
import { Database } from '../../db/client.ts'
import { bookings, occurrences, programs } from '../../db/schema.ts'
import { loadProgramHostsMap } from '../../domain/bookings/index.ts'
import { fillingBookingCondition, requireProgramById } from '../../domain/queries.ts'
import type { AppContext } from '../../env.ts'
import { getStaffOrganization, requirePermission } from '../../http/auth.ts'
import { apiError } from '../../http/errors.ts'
import { readJsonObject } from '../../http/idempotency.ts'
import { effectHandler } from '../../http/runtime.ts'
import { dayRangeInTimeZone, localDateTimeToUtc } from '../../http/time.ts'
import { loadProgramDetail } from './shared.ts'

const MAX_WEEKS = 26
const DEFAULT_OCCURRENCE_DAYS = 14
const MAX_OCCURRENCE_DAYS = 62
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/
const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/

export const staffProgramScheduleRoutes = new Hono<AppContext>()

staffProgramScheduleRoutes.post(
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

      const slots: { startsIso: string; endsIso: string }[] = []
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
        slots.push({
          startsIso: DateTime.formatIso(startsAt),
          endsIso: DateTime.formatIso(DateTime.add(startsAt, { minutes: program.durationMinutes })),
        })
      }

      yield* database.batch((db) =>
        slots.map(({ startsIso, endsIso }) =>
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
        ),
      )

      const detail = yield* loadProgramDetail(organization, program.id, now)
      return c.json({ data: detail }, 201)
    }),
  ),
)

staffProgramScheduleRoutes.get(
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
