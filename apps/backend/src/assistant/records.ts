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

function listOf(value: unknown, path: readonly string[], prefix: readonly string[] = []): readonly string[] {
  if (Array.isArray(value)) return value.reduce<readonly string[]>((found, item) => deeper(found, listOf(item, path, prefix)), prefix)
  const [key, ...rest] = path
  if (key === undefined || !Predicate.isObject(value)) return []
  return listOf((value as Record<string, unknown>)[key], rest, [...prefix, key])
}
const deeper = (left: readonly string[], right: readonly string[]) => (right.length > left.length ? right : left)
const listHolding = (rows: readonly unknown[], field: string) =>
  rows.reduce<readonly string[]>((found, row) => deeper(found, listOf(row, field.split('.'))), []).join('.')

function unfold(value: unknown, path: readonly string[]): unknown[] {
  if (Array.isArray(value)) return value.length > 0 ? value.flatMap((item) => unfold(item, path)) : [undefined]
  const [key, ...rest] = path
  if (key === undefined || !Predicate.isObject(value)) return [value]
  const record = value as Record<string, unknown>
  return unfold(record[key], rest).map((inner) => ({ ...record, [key]: inner }))
}

interface Totals {
  where: readonly Filter[]
  sum: readonly string[]
  groupBy?: string
  period: 'day' | 'month'
  timezone: string
}

// WHY: A sale can hold two payments. So a total over a list counts its items, or one sale adds its full amount to cash and to bank transfer.
export function totalRows(rows: readonly unknown[], { where, sum, groupBy, period, timezone }: Totals) {
  const holding = new Map([...sum, ...(groupBy ? [groupBy] : [])].map((field) => [field, listHolding(rows, field)]))
  const lists = [...new Set(holding.values())].filter(Boolean)
  if (lists.length > 1) return { ok: false as const, problem: `${lists.join(' and ')} are separate lists. Add them up in separate calls.` }
  const list = lists[0] ?? ''
  const whole = sum.filter((field) => list && !holding.get(field))
  if (whole.length > 0) {
    return { ok: false as const, problem: `${whole.join(', ')} belongs to the whole record, and one record can hold several ${list}. Sum a field of ${list}, or leave out ${list}.` }
  }
  const inList = ({ field }: Filter) => Boolean(list) && listHolding(rows, field) === list
  const kept = filterRows(rows, where.filter((filter) => !inList(filter)), timezone)
  const units = kept.flatMap((row) => {
    const items = list ? unfold(row, list.split('.')) : [row]
    return filterRows(items, where.filter(inList), timezone).map((item) => ({ row, item }))
  })
  const total = (members: typeof units) => ({
    count: new Set(members.map(({ row }) => row)).size,
    ...sumOf(members.map(({ item }) => item), sum),
  })
  if (!groupBy) return { ok: true as const, totals: total(units) }
  const groups = new Map<string, typeof units>()
  for (const unit of units) {
    const [value = 'none'] = at(unit.item, groupBy)
    const name = isMoment(value) ? dayOf(value, timezone).slice(0, period === 'month' ? 7 : 10) : String(value)
    groups.set(name, [...(groups.get(name) ?? []), unit])
  }
  const counted = [...groups].map(([group, members]) => ({ group, ...total(members) }))
  return { ok: true as const, totals: { ...total(units), group_count: counted.length, groups: counted.slice(0, MAX_GROUPS) } }
}
