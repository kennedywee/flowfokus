function zonedParts(date: Date, timeZone: string): {
  year: number
  month: number
  day: number
  hour: number
  minute: number
  second: number
} {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  })
  const parts = formatter.formatToParts(date)
  const read = (type: Intl.DateTimeFormatPartTypes): number => {
    const value = parts.find((part) => part.type === type)?.value ?? '0'
    return Number.parseInt(value, 10)
  }
  return {
    year: read('year'),
    month: read('month'),
    day: read('day'),
    hour: read('hour'),
    minute: read('minute'),
    second: read('second'),
  }
}

export function localDateTimeToUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timeZone: string,
): Date {
  const targetUtc = Date.UTC(year, month - 1, day, hour, minute, 0)
  let instant = targetUtc
  for (let i = 0; i < 2; i += 1) {
    const observed = zonedParts(new Date(instant), timeZone)
    const observedUtc = Date.UTC(
      observed.year,
      observed.month - 1,
      observed.day,
      observed.hour,
      observed.minute,
      observed.second,
    )
    instant -= observedUtc - targetUtc
  }
  return new Date(instant)
}

export function dayRangeInTimeZone(now: Date, timeZone: string, days: number): { from: Date; to: Date } {
  const local = zonedParts(now, timeZone)
  const from = localDateTimeToUtc(local.year, local.month, local.day, 0, 0, timeZone)
  const endCalendar = new Date(Date.UTC(local.year, local.month - 1, local.day + days))
  const to = localDateTimeToUtc(
    endCalendar.getUTCFullYear(),
    endCalendar.getUTCMonth() + 1,
    endCalendar.getUTCDate(),
    0,
    0,
    timeZone,
  )
  return { from, to }
}
