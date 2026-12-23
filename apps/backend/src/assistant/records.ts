import { formatMoney } from '@flowfokus/api'
import { DateTime, Predicate } from 'effect'
import { dayInTimeZone } from '../http/time.ts'

const MAX_BYTES = 30_000
const MAX_RESULT_BYTES = 8_000
const MAX_GROUPS = 100
const MOMENT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/
// WHY: The link of an invitation lets anyone who has it join the staff.
const SECRET = /(^|_)url$/

export const isMoment = (value: unknown): value is string => Predicate.isString(value) && MOMENT.test(value)
export const isMoney = (key: string) => key.endsWith('_minor')

export const FILTER_TESTS = ['is', 'is_not', 'contains', 'from', 'to', 'missing'] as const
export interface Filter {
  field: string
  test: (typeof FILTER_TESTS)[number]
  value?: string | number | boolean
}

export const showMoment = (value: string, timeZone: string) =>
  new Date(value).toLocaleString('en-GB', { timeZone, day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true })

export function prune(value: unknown, timezone: string): unknown {
  if (Array.isArray(value)) return value.map((item) => prune(item, timezone))
  if (!Predicate.isObject(value)) return value
  return Object.fromEntries(
    Object.entries(value).flatMap(([key, inner]) => {
      if (inner === null || SECRET.test(key) || (Array.isArray(inner) && inner.length === 0)) return []
      const pair = [key, prune(inner, timezone)]
      return key === 'starts_at' && isMoment(inner) ? [pair, ['starts_at_local', showMoment(inner, timezone)]] : [pair]
    }),
  )
}

function valuesAt(value: unknown, path: readonly string[]): unknown[] {
  if (Array.isArray(value)) return value.flatMap((item) => valuesAt(item, path))
  const [key, ...rest] = path
  if (key === undefined) return [value]
  return Predicate.isObject(value) ? valuesAt((value as Record<string, unknown>)[key], rest) : []
}
const isScalar = (value: unknown): value is string | number | boolean =>
  Predicate.isString(value) || Predicate.isNumber(value) || Predicate.isBoolean(value)
const at = (row: unknown, field: string) => valuesAt(row, field.split('.')).filter(isScalar)

const dayOf = (moment: string, timezone: string) => dayInTimeZone(DateTime.makeUnsafe(moment), timezone)
const same = (left: unknown, right: unknown) => String(left).toLowerCase() === String(right).toLowerCase()

function compare(found: unknown, value: unknown, timezone: string): number {
  if (Predicate.isNumber(found)) return found - Number(value)
  const text = isMoment(found) ? dayOf(found, timezone) : String(found)
  const limit = String(value)
  // WHY: A shorter limit, such as 2026-12, covers everything that starts with it.
  const cut = text.slice(0, limit.length)
  return cut < limit ? -1 : cut > limit ? 1 : 0
}

function passes(row: unknown, { field, test, value }: Filter, timezone: string): boolean {
  const found = at(row, field)
  if (test === 'missing') return found.length === 0
  const equals = (item: unknown) => same(item, value) || (isMoment(item) && dayOf(item, timezone) === value)
  if (test === 'is_not') return !found.some(equals)
  return found.some((item) => {
    if (test === 'is') return equals(item)
    if (test === 'contains') return String(item).toLowerCase().includes(String(value).toLowerCase())
    const order = compare(item, value, timezone)
    return test === 'from' ? order >= 0 : order <= 0
  })
}

export const filterRows = (rows: readonly unknown[], where: readonly Filter[], timezone: string) =>
  rows.filter((row) => where.every((filter) => passes(row, filter, timezone)))

// WHY: A misspelled field would match nothing, and the model would report an empty list as a fact.
export function unknownFields(rows: readonly unknown[], fields: readonly string[]): string[] {
  const exists = (value: unknown, path: readonly string[]): boolean => {
    if (Array.isArray(value)) return value.length === 0 || value.some((item) => exists(item, path))
    const [key, ...rest] = path
    if (key === undefined || value === null) return true
    return Predicate.isObject(value) && key in value && exists((value as Record<string, unknown>)[key], rest)
  }
  return rows.length === 0 ? [] : fields.filter((field) => !rows.some((row) => exists(row, field.split('.'))))
}

export function fieldsOf(value: unknown, prefix = '', depth = 3): string[] {
  const record: unknown = Array.isArray(value) ? value[0] : value
  if (!Predicate.isObject(record) || depth === 0) return prefix ? [prefix] : []
  return Object.entries(record).flatMap(([key, inner]) => fieldsOf(inner, prefix ? `${prefix}.${key}` : key, depth - 1))
}

const bytesOf = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length

export function fitRows(rows: readonly unknown[], timezone: string) {
  const shown: unknown[] = []
  let size = 0
  for (const row of rows) {
    const pruned = prune(row, timezone)
    size += bytesOf(pruned)
    if (size > MAX_BYTES) break
    shown.push(pruned)
  }
  return { total: rows.length, shown: shown.length, records: shown }
}

export const isTooLarge = (value: unknown) => bytesOf(value) > MAX_BYTES * 2

export function showResult(data: unknown, timezone: string): string | null {
  const shown = prune(data, timezone)
  return bytesOf(shown) > MAX_RESULT_BYTES ? null : JSON.stringify(shown)
}

const currencyOf = (row: unknown) => at(row, 'currency').find(Predicate.isString) ?? null

function sumOf(rows: readonly unknown[], fields: readonly string[]) {
  return Object.fromEntries(
    fields.map((field) => {
      const amount = rows.flatMap((row) => at(row, field)).reduce((sum: number, value) => sum + (Predicate.isNumber(value) ? value : 0), 0)
      const currency = isMoney(field) ? rows.map(currencyOf).find(Boolean) : null
      return [field, currency ? formatMoney(amount, currency) : amount]
    }),
  )
}

export function totalRows(
  rows: readonly unknown[],
  { sum, groupBy, period, timezone }: { sum: readonly string[]; groupBy?: string; period: 'day' | 'month'; timezone: string },
) {
  const all = { count: rows.length, ...sumOf(rows, sum) }
  if (!groupBy) return all
  const groups = new Map<string, unknown[]>()
  for (const row of rows) {
    const found = at(row, groupBy)
    const names = new Set(
      (found.length > 0 ? found : ['none']).map((value) =>
        isMoment(value) ? dayOf(value, timezone).slice(0, period === 'month' ? 7 : 10) : String(value),
      ),
    )
    for (const name of names) groups.set(name, [...(groups.get(name) ?? []), row])
  }
  const counted = [...groups].map(([group, members]) => ({ group, count: members.length, ...sumOf(members, sum) }))
  return { ...all, group_count: counted.length, groups: counted.slice(0, MAX_GROUPS) }
}
