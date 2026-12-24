import type { Permission } from '@flowfokus/api'
import { DateTime } from 'effect'
import { dayInTimeZone } from '../../../http/time.ts'
import type { StoredValues } from '../../db/schema.ts'

export const MAX_ROWS = 5000

export interface RecordReader {
  organization: { id: string; timezone: string; currency: string }
  permissions: readonly Permission[]
  nowIso: string
}
export interface RecordFilter {
  ids?: readonly string[]
  memberId?: string
  past?: boolean
}

export interface Row {
  id: string
  at: string
  values: StoredValues
}

export const only = (values: Record<string, StoredValues[string] | null | undefined>): StoredValues =>
  Object.fromEntries(Object.entries(values).flatMap(([id, value]) => (value === null || value === undefined ? [] : [[id, value]])))

export const dayOf = (iso: string, { organization }: RecordReader) => dayInTimeZone(DateTime.makeUnsafe(iso), organization.timezone)
export const timeOf = (iso: string, { organization }: RecordReader) =>
  new Date(iso).toLocaleTimeString('en-GB', { timeZone: organization.timezone, hour: '2-digit', minute: '2-digit' })

export function amounts(currency: string) {
  const digits = new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2
  return (minor: number) => minor / 10 ** digits
}
