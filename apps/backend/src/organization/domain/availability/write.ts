import { and, eq } from 'drizzle-orm'
import { DateTime, Effect, Predicate } from 'effect'
import { apiError } from '../../../http/errors.ts'
import { Database, transact } from '../../db/client.ts'
import { hostHours, hostTimeOff, locations } from '../../db/schema.ts'
import { readDay, timeOnDay } from './periods.ts'

const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/
const MAX_HOURS = 50
const MAX_DAYS_OFF = 366

const invalid = (details: Record<string, string[]>) =>
  apiError(422, 'validation_failed', 'Working hours are invalid.', details)
const clockOf = (value: unknown) => (Predicate.isString(value) && CLOCK.test(value) ? value : null)

export const saveHostHours = Effect.fn('Availability.saveHostHours')(function* (
  organizationId: string,
  hostId: string,
  rawHours: unknown,
  nowIso: string,
) {
  if (!Array.isArray(rawHours) || rawHours.length > MAX_HOURS) {
    return yield* invalid({ hours: [`must be a list of at most ${MAX_HOURS}`] })
  }
  const database = yield* Database
  const places = yield* database.query((db) =>
    db.select({ id: locations.id }).from(locations).where(eq(locations.organizationId, organizationId)),
  )
  const hours: { locationId: string; weekday: number; startsAt: string; endsAt: string }[] = []
  for (const raw of rawHours as unknown[]) {
    const item = Predicate.isObject(raw) ? (raw as Record<string, unknown>) : {}
    const place = places.find(({ id }) => id === item.location_id)
    if (!place) return yield* invalid({ hours: ['name a location that was not found'] })
    const { weekday } = item
    if (!Predicate.isNumber(weekday) || !Number.isInteger(weekday) || weekday < 0 || weekday > 6) {
      return yield* invalid({ hours: ['need a weekday from 0 to 6'] })
    }
    const startsAt = clockOf(item.starts_at)
    const endsAt = clockOf(item.ends_at)
    if (!startsAt || !endsAt || endsAt <= startsAt) return yield* invalid({ hours: ['must end after they start'] })
    if (hours.some((other) => other.weekday === weekday && other.startsAt < endsAt && startsAt < other.endsAt)) {
      return yield* invalid({ hours: ['cannot overlap on one day'] })
    }
    hours.push({ locationId: place.id, weekday, startsAt, endsAt })
  }
  yield* database.batch((db) => [
    db.delete(hostHours).where(and(eq(hostHours.organizationId, organizationId), eq(hostHours.hostId, hostId))),
    ...hours.map((item) =>
      db
        .insert(hostHours)
        .values({ id: crypto.randomUUID(), organizationId, hostId, ...item, createdAt: nowIso, updatedAt: nowIso }),
    ),
  ])
}, transact)

export const addTimeOff = Effect.fn('Availability.addTimeOff')(function* (
  { id: organizationId, timezone }: { id: string; timezone: string },
  hostId: string,
  body: Record<string, unknown>,
  nowIso: string,
) {
  const from = readDay(body.from)
  const to = body.to === undefined || body.to === null ? from : readDay(body.to)
  if (!from) return yield* invalid({ from: ['must be YYYY-MM-DD'] })
  if (!to || to.epochMilliseconds < from.epochMilliseconds) return yield* invalid({ to: ['must be on or after from'] })
  if (DateTime.toEpochMillis(DateTime.subtract(to, { days: MAX_DAYS_OFF })) > from.epochMilliseconds) {
    return yield* invalid({ to: [`must be within ${MAX_DAYS_OFF} days`] })
  }
  const partOfDay = 'starts_at' in body || 'ends_at' in body
  const startsAt = partOfDay ? clockOf(body.starts_at) : '00:00'
  const endsAt = partOfDay ? clockOf(body.ends_at) : '00:00'
  if (partOfDay && (!startsAt || !endsAt || endsAt <= startsAt || to.epochMilliseconds !== from.epochMilliseconds)) {
    return yield* invalid({ ends_at: ['must be after starts_at, on one day'] })
  }
  const start = timeOnDay(from, startsAt!, timezone)
  const end = timeOnDay(partOfDay ? to : DateTime.add(to, { days: 1 }), endsAt!, timezone)
  const endIso = new Date(end).toISOString()
  if (endIso <= nowIso) return yield* invalid({ to: ['must not be in the past'] })
  const database = yield* Database
  yield* database.query((db) =>
    db.insert(hostTimeOff).values({
      id: crypto.randomUUID(),
      organizationId,
      hostId,
      startsAt: new Date(start).toISOString(),
      endsAt: endIso,
      createdAt: nowIso,
      updatedAt: nowIso,
    }),
  )
}, transact)

export const removeTimeOff = Effect.fn('Availability.removeTimeOff')(function* (
  organizationId: string,
  hostId: string,
  timeOffId: string,
) {
  const database = yield* Database
  const match = and(
    eq(hostTimeOff.organizationId, organizationId),
    eq(hostTimeOff.hostId, hostId),
    eq(hostTimeOff.id, timeOffId),
  )
  const found = yield* database.query((db) => db.select().from(hostTimeOff).where(match).limit(1))
  if (!found[0]) return yield* apiError(404, 'not_found', 'The record was not found.')
  yield* database.query((db) => db.delete(hostTimeOff).where(match))
}, transact)
