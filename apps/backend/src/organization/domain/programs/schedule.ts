import { DateTime, Effect, Predicate } from 'effect'
import { apiError } from '../../../http/errors.ts'
import { localDateTimeToUtc } from '../../../http/time.ts'
import { Database, transact } from '../../db/client.ts'
import { occurrences } from '../../db/schema.ts'
import { requireProgramById } from '../queries.ts'

const MAX_WEEKS = 26
const MAX_SESSIONS = 1000
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/
const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/

export const scheduleOccurrences = Effect.fn('Programs.scheduleOccurrences')(function* (
  { id: organizationId, timezone }: { id: string; timezone: string },
  programId: string,
  body: Record<string, unknown>,
  now: DateTime.Utc,
) {
  const database = yield* Database
  const program = yield* requireProgramById(organizationId, programId)

  const dateMatch = Predicate.isString(body.date) ? DATE_RE.exec(body.date.trim()) : null
  if (!dateMatch) return yield* apiError(422, 'schedule_invalid', 'date must be YYYY-MM-DD')

  const timeMatch = Predicate.isString(body.time) ? TIME_RE.exec(body.time.trim()) : null
  if (!timeMatch) return yield* apiError(422, 'schedule_invalid', 'time must be HH:MM')

  const untilMatch = Predicate.isString(body.until) ? TIME_RE.exec(body.until.trim()) : null
  if (body.until !== undefined && !untilMatch) return yield* apiError(422, 'schedule_invalid', 'until must be HH:MM')

  const weeks = body.weeks === undefined ? 1 : body.weeks
  if (!Predicate.isNumber(weeks) || !Number.isInteger(weeks) || weeks < 1 || weeks > MAX_WEEKS) {
    return yield* apiError(422, 'schedule_invalid', `weeks must be between 1 and ${MAX_WEEKS}`)
  }

  const startYear = Number.parseInt(dateMatch[1]!, 10)
  const startMonth = Number.parseInt(dateMatch[2]!, 10)
  const startDay = Number.parseInt(dateMatch[3]!, 10)
  const hour = Number.parseInt(timeMatch[1]!, 10)
  const minute = Number.parseInt(timeMatch[2]!, 10)

  const start = hour * 60 + minute
  const end = untilMatch ? Number.parseInt(untilMatch[1]!, 10) * 60 + Number.parseInt(untilMatch[2]!, 10) : start + program.durationMinutes
  const starts = Array.from({ length: Math.floor((end - start) / program.durationMinutes) }, (_, index) => start + index * program.durationMinutes)
  if (starts.length === 0) return yield* apiError(422, 'schedule_invalid', 'until must leave time for one session')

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
  const nowIso = DateTime.formatIso(now)

  const slots: { startsIso: string; endsIso: string }[] = []
  for (let offset = 0; offset < weeks * 7; offset += 1) {
    const day = DateTime.add(startCalendar, { days: offset })
    const dayParts = DateTime.toPartsUtc(day)
    if (!weekdaySet.has(dayParts.weekDay)) continue
    for (const at of starts) {
      const startsAt = localDateTimeToUtc(dayParts.year, dayParts.month, dayParts.day, Math.floor(at / 60), at % 60, timezone)
      slots.push({
        startsIso: DateTime.formatIso(startsAt),
        endsIso: DateTime.formatIso(DateTime.add(startsAt, { minutes: program.durationMinutes })),
      })
    }
  }
  if (slots.length > MAX_SESSIONS) {
    return yield* apiError(422, 'schedule_invalid', `One request can add up to ${MAX_SESSIONS} sessions. Choose fewer weeks`)
  }

  yield* database.batch((db) =>
    slots.map(({ startsIso, endsIso }) =>
      db
        .insert(occurrences)
        .values({
          id: crypto.randomUUID(),
          organizationId: organizationId,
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
}, transact)
