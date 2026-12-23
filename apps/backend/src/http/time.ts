import { Clock, DateTime, Effect, Layer, Option } from 'effect'

export function isValidTimeZone(timeZone: string): boolean {
  return Option.isSome(DateTime.zoneMakeNamed(timeZone))
}

export function localDateTimeToUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timeZone: string,
): DateTime.Utc {
  const zoned = DateTime.makeZonedUnsafe(
    { year, month, day, hour, minute, second: 0, millisecond: 0 },
    { timeZone, adjustForTimeZone: true },
  )
  return DateTime.toUtc(zoned)
}

export function dayRangeInTimeZone(
  now: DateTime.Utc,
  timeZone: string,
  days: number,
): { from: DateTime.Utc; to: DateTime.Utc } {
  const zoned = DateTime.setZoneNamedUnsafe(now, timeZone)
  const start = DateTime.startOf(zoned, 'day')
  // WHY: Some zones skip midnight when the clocks change, so that day starts at 01:00. The next one does not.
  const end = DateTime.startOf(DateTime.add(start, { days }), 'day')
  return {
    from: DateTime.toUtc(start),
    to: DateTime.toUtc(end),
  }
}

export const dayInTimeZone = (now: DateTime.Utc, timeZone: string): string =>
  DateTime.formatIsoDate(DateTime.setZoneNamedUnsafe(now, timeZone))

export function clockLayer(now: () => Date): Layer.Layer<never> {
  return Layer.effect(
    Clock.Clock,
    Effect.gen(function* () {
      const base = yield* Clock.Clock
      const readMs = () => now().getTime()
      const readNanos = () => BigInt(readMs()) * 1_000_000n
      return {
        currentTimeMillisUnsafe: readMs,
        currentTimeMillis: Effect.sync(readMs),
        currentTimeNanosUnsafe: readNanos,
        currentTimeNanos: Effect.sync(readNanos),
        monotonicTimeNanosUnsafe: () => base.monotonicTimeNanosUnsafe(),
        monotonicTimeNanos: base.monotonicTimeNanos,
        sleep: (duration) => base.sleep(duration),
      }
    }),
  )
}

export const readMoment = (timeZone: string) =>
  Effect.map(DateTime.now, (now) => ({ nowIso: DateTime.formatIso(now), today: dayInTimeZone(now, timeZone) }))
