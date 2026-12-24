import type { Schemas } from '@flowfokus/api'
import { Predicate } from 'effect'
import type {
  MetaobjectDefinitionRow,
  MetaobjectEntryRow,
  StoredAction,
  StoredAutomation,
  StoredField,
  StoredRule,
  StoredValues,
} from '../../db/schema.ts'

type Filter = Schemas['AppFilter']
type Logic = Pick<MetaobjectDefinitionRow, 'fields' | 'rules'>

export const fitsFilter = (filter: Filter | undefined, values: StoredValues): boolean =>
  !filter || (values[filter.field] ?? (filter.value === false ? false : undefined)) === filter.value

type Start = StoredAutomation['start']
type EventStart = Extract<Start, { kind: 'booking.confirmed' | 'booking.cancelled' | 'sale.paid' }>

export const isEventStart = (start: Start): start is EventStart =>
  start.kind === 'booking.confirmed' || start.kind === 'booking.cancelled' || start.kind === 'sale.paid'

export const listAvailable = (actions: readonly StoredAction[], values: StoredValues): string[] =>
  actions.filter(({ when }) => fitsFilter(when, values)).map(({ id }) => id)

const labelOf = (fields: readonly Pick<StoredField, 'id' | 'label'>[], fieldId: string) =>
  fields.find(({ id }) => id === fieldId)?.label ?? fieldId

function describeFilter(fields: readonly Pick<StoredField, 'id' | 'label'>[], { field, value }: Filter): string {
  const label = labelOf(fields, field)
  if (Predicate.isString(value)) return `${label} is ${value}`
  return value ? `${label} is ticked` : `${label} is not ticked`
}

export const describeRule = (fields: readonly Pick<StoredField, 'id' | 'label'>[], rule: StoredRule): string =>
  rule.kind === 'unique'
    ? `${labelOf(fields, rule.field)} is unique`
    : `${labelOf(fields, rule.field)} is needed when ${describeFilter(fields, rule.when)}`

function describeStart(fields: readonly Pick<StoredField, 'id' | 'label'>[], start: StoredAutomation['start']): string {
  switch (start.kind) {
    case 'added':
    case 'changed':
      return `when an entry is ${start.kind}`
    case 'booking.confirmed':
      return `when a ${start.first ? 'first ' : ''}booking is made${start.programs ? ' for chosen programs' : ''}`
    case 'booking.cancelled':
      return `when a booking is cancelled${start.programs ? ' for chosen programs' : ''}`
    case 'sale.paid':
      return `when a sale is paid${start.products ? ' for chosen products' : ''}`
    case 'date': {
      const label = labelOf(fields, start.field)
      if (start.days === 0) return `on ${label}`
      const days = Math.abs(start.days)
      return `${days} ${days === 1 ? 'day' : 'days'} ${start.days > 0 ? 'after' : 'before'} ${label}`
    }
  }
}

export const describeAutomation = (
  { fields, actions }: { fields: readonly Pick<StoredField, 'id' | 'label'>[]; actions: readonly StoredAction[] },
  { action, start }: StoredAutomation,
): string => {
  const label = action === undefined ? 'Add an entry' : (actions.find(({ id }) => id === action)?.label ?? action)
  return `${label} ${describeStart(fields, start)}`
}

const comparable = (value: StoredValues[string] | undefined) =>
  Predicate.isString(value) ? value.trim().toLowerCase() : value

export function findBrokenRules(
  { fields, rules }: Logic,
  values: StoredValues,
  others: readonly Pick<MetaobjectEntryRow, 'values'>[],
): Record<string, string[]> {
  const broken: Record<string, string[]> = {}
  for (const rule of rules) {
    const value = comparable(values[rule.field])
    if (rule.kind === 'needed_when') {
      if (value === undefined && fitsFilter(rule.when, values)) {
        broken[rule.field] = [`is needed when ${describeFilter(fields, rule.when)}`]
      }
    } else if (value !== undefined && others.some((other) => comparable(other.values[rule.field]) === value)) {
      broken[rule.field] = ['is already used by another entry']
    }
  }
  return broken
}
