import type { Schemas } from '@flowfokus/api'
import { DateTime } from 'effect'
import { dayInTimeZone, localDateTimeToUtc } from '../../../http/time.ts'

type DailyTrigger = Extract<Schemas['AutomationTrigger'], { time: string }>

export const isDaily = (trigger: Schemas['AutomationTrigger']): trigger is DailyTrigger => 'time' in trigger

export const addDays = (day: string, days: number) =>
  DateTime.formatIsoDate(DateTime.add(DateTime.makeUnsafe(`${day}T00:00:00Z`), { days }))

export const dayOf = (iso: string, timeZone: string) => dayInTimeZone(DateTime.makeUnsafe(iso), timeZone)

export function timeOn(day: string, time: string, timeZone: string): string {
  const [year = 0, month = 0, date = 0] = day.split('-').map(Number)
  const [hour = 0, minute = 0] = time.split(':').map(Number)
  return DateTime.formatIso(localDateTimeToUtc(year, month, date, hour, minute, timeZone))
}

export function nextTime(nowIso: string, time: string, timeZone: string): string {
  const today = dayOf(nowIso, timeZone)
  const first = timeOn(today, time, timeZone)
  return first > nowIso ? first : timeOn(addDays(today, 1), time, timeZone)
}

export const waitDays = (nowIso: string, days: number, timeZone: string): string =>
  DateTime.formatIso(DateTime.toUtc(DateTime.add(DateTime.setZoneNamedUnsafe(DateTime.makeUnsafe(nowIso), timeZone), { days })))

export function birthdayIn(year: string, birthday: string): string {
  const day = birthday.slice(5)
  const isLeap = new Date(Date.UTC(Number(year), 1, 29)).getUTCMonth() === 1
  return `${year}-${day === '02-29' && !isLeap ? '02-28' : day}`
}
