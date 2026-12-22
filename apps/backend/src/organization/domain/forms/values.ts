import { Predicate } from 'effect'
import type { StoredField, StoredValues } from '../../db/schema.ts'

const MAX_TEXT = 500
const MAX_LONG_TEXT = 5000
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

type Value = StoredValues[string]
type CheckedValue = { value: Value | undefined } | { error: string }

function isCalendarDate(value: string): boolean {
  if (!DATE_RE.test(value)) return false
  const parsed = new Date(`${value}T00:00:00.000Z`)
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(value)
}

function readText(raw: unknown, max: number): CheckedValue {
  if (!Predicate.isString(raw)) return { error: 'is not text' }
  const value = raw.trim()
  if (value.length > max) return { error: `is too long (maximum is ${max} characters)` }
  return { value: value || undefined }
}

function readChoices(raw: unknown, options: readonly string[]): CheckedValue {
  if (!Array.isArray(raw) || !raw.every(Predicate.isString)) return { error: 'is not a list of options' }
  if (raw.some((choice) => !options.includes(choice))) return { error: 'is not one of the options' }
  const value = options.filter((option) => raw.includes(option))
  return { value: value.length > 0 ? value : undefined }
}

function readValue(field: StoredField, raw: unknown): CheckedValue {
  if (raw === undefined || raw === null || raw === '') return { value: undefined }
  switch (field.kind) {
    case 'text':
      return readText(raw, MAX_TEXT)
    case 'long_text':
      return readText(raw, MAX_LONG_TEXT)
    case 'number':
      return Predicate.isNumber(raw) && Number.isFinite(raw) ? { value: raw } : { error: 'is not a number' }
    case 'date':
      return Predicate.isString(raw) && isCalendarDate(raw) ? { value: raw } : { error: 'is not a date' }
    case 'choice':
      return Predicate.isString(raw) && field.options.includes(raw)
        ? { value: raw }
        : { error: 'is not one of the options' }
    case 'choices':
      return readChoices(raw, field.options)
    case 'reference':
      return Predicate.isString(raw) ? { value: raw } : { error: 'is not a record' }
    case 'checkbox':
      return Predicate.isBoolean(raw) ? { value: raw } : { error: 'is not true or false' }
  }
}

export function checkValues(
  fields: readonly StoredField[],
  raw: unknown,
): { values: StoredValues; errors: Record<string, string[]> } {
  const input = Predicate.isObject(raw) ? (raw as Record<string, unknown>) : {}
  const values: StoredValues = {}
  const errors: Record<string, string[]> = {}
  for (const field of fields) {
    const checked = readValue(field, Object.hasOwn(input, field.id) ? input[field.id] : undefined)
    if ('error' in checked) {
      errors[field.id] = [checked.error]
    } else if (field.required && (checked.value === undefined || checked.value === false)) {
      errors[field.id] = [field.kind === 'checkbox' ? 'must be ticked' : 'is required']
    } else if (checked.value !== undefined) {
      values[field.id] = checked.value
    }
  }
  const known = new Set(fields.map((field) => field.id))
  for (const id of Object.keys(input)) if (!known.has(id)) errors[id] = ['is not a known field']
  return { values, errors }
}
