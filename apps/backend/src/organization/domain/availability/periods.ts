import { DateTime } from 'effect'
import { localDateTimeToUtc } from '../../../http/time.ts'

export interface Period {
  start: number
  end: number
}

const MINUTE_MS = 60_000

const overlaps = (a: Period, b: Period) => a.start < b.end && b.start < a.end

export function readDay(value: unknown): DateTime.Utc | null {
  const match = typeof value === 'string' ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim()) : null
  if (!match) return null
  const [year, month, day] = match.slice(1).map(Number) as [number, number, number]
  if (month < 1 || month > 12 || day < 1 || day > 31) return null
  const date = DateTime.makeUnsafe({ year, month, day })
  const parts = DateTime.toPartsUtc(date)
  return parts.month === month && parts.day === day ? date : null
}

export function timeOnDay(day: DateTime.Utc, clock: string, timezone: string): number {
  const { year, month, day: date } = DateTime.toPartsUtc(day)
  const [hour, minute] = clock.split(':').map(Number) as [number, number]
  return DateTime.toEpochMillis(localDateTimeToUtc(year, month, date, hour, minute, timezone))
}

export function workingPeriods<Hours extends { weekday: number; startsAt: string; endsAt: string }>(
  hours: readonly Hours[],
  from: DateTime.Utc,
  days: number,
  timezone: string,
): (Period & { hours: Hours })[] {
  return Array.from({ length: days }, (_, offset) => DateTime.add(from, { days: offset })).flatMap((day) =>
    hours
      .filter(({ weekday }) => weekday === DateTime.toPartsUtc(day).weekDay)
      .map((item) => ({
        hours: item,
        start: timeOnDay(day, item.startsAt, timezone),
        end: timeOnDay(day, item.endsAt, timezone),
      })),
  )
}

export function withoutPeriods(whole: Period, taken: readonly Period[]): Period[] {
  return [...taken]
    .sort((a, b) => a.start - b.start)
    .reduce<Period[]>(
      (free, block) =>
        free.flatMap((period) =>
          overlaps(period, block)
            ? [
                { start: period.start, end: block.start },
                { start: block.end, end: period.end },
              ].filter(({ start, end }) => end > start)
            : [period],
        ),
      [whole],
    )
}

// WHY: Times count from the start of the working hours, so a booking never moves the other open times.
export function openStarts(whole: Period, minutes: number, taken: readonly Period[], after: number): number[] {
  const length = minutes * MINUTE_MS
  const count = Math.max(0, Math.floor((whole.end - whole.start) / length))
  return Array.from({ length: count }, (_, index) => whole.start + index * length).filter(
    (start) => start > after && !taken.some((block) => overlaps(block, { start, end: start + length })),
  )
}
