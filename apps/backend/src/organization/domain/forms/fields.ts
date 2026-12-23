import { Predicate } from 'effect'
import type { StoredField } from '../../db/schema.ts'

const FIELD_KINDS = ['text', 'long_text', 'number', 'date', 'choice', 'choices', 'checkbox', 'reference'] as const
const REFERENCE_TARGETS = ['member', 'program', 'price', 'sale'] as const
export const MAX_FIELDS = 20
const MAX_LABEL = 200
const MAX_OPTIONS = 30
const MAX_OPTION = 100

type Checked<T> = { ok: true; value: T } | { ok: false; error: string }

const fail = (error: string) => ({ ok: false, error }) as const

const isFieldKind = (value: unknown): value is StoredField['kind'] =>
  (FIELD_KINDS as readonly unknown[]).includes(value)

function readOptions(kind: StoredField['kind'], raw: unknown): Checked<string[]> {
  if (kind !== 'choice' && kind !== 'choices') return { ok: true, value: [] }
  if (!Array.isArray(raw) || !raw.every(Predicate.isString)) return fail('needs options')
  const options = raw.map((option) => option.trim())
  if (options.length === 0) return fail('needs options')
  if (options.length > MAX_OPTIONS) return fail(`can have at most ${MAX_OPTIONS} options`)
  if (options.some((option) => !option || option.length > MAX_OPTION)) return fail('has an option that is blank or too long')
  if (new Set(options).size !== options.length) return fail('has the same option twice')
  return { ok: true, value: options }
}

const isReferenceTarget = (value: unknown): value is NonNullable<StoredField['reference_target']> =>
  (REFERENCE_TARGETS as readonly unknown[]).includes(value)

function readField(
  raw: unknown,
  current: ReadonlyMap<string, StoredField>,
  { references }: { references: boolean },
): Checked<StoredField> {
  if (!Predicate.isObject(raw)) return fail('is not a field')
  const input = raw as Record<string, unknown>
  const label = Predicate.isString(input.label) ? input.label.trim() : ''
  if (!label) return fail('needs a label')
  if (label.length > MAX_LABEL) return fail('has a label that is too long')
  if (!isFieldKind(input.kind) || (input.kind === 'reference' && !references)) return fail('has an unknown kind')
  const target = input.kind === 'reference' ? input.reference_target : undefined
  if (input.kind === 'reference' && !isReferenceTarget(target)) return fail('needs a target')
  if (input.id !== undefined) {
    const kept = Predicate.isString(input.id) ? current.get(input.id) : undefined
    if (!kept) return fail('is not a known field')
    if (kept.kind !== input.kind) return fail('cannot change its kind')
    if (kept.reference_target !== target) return fail('cannot change its target')
  }
  const options = readOptions(input.kind, input.options)
  if (!options.ok) return options
  return {
    ok: true,
    value: {
      id: Predicate.isString(input.id) ? input.id : crypto.randomUUID(),
      label,
      kind: input.kind,
      required: input.required === true,
      highlight: input.highlight === true,
      options: options.value,
      ...(isReferenceTarget(target) ? { reference_target: target } : {}),
    },
  }
}

export function readFields(
  raw: unknown,
  current: readonly StoredField[],
  allow: { references: boolean } = { references: false },
): Checked<StoredField[]> {
  if (!Array.isArray(raw) || raw.length === 0) return fail('needs at least one field')
  if (raw.length > MAX_FIELDS) return fail(`can have at most ${MAX_FIELDS}`)
  const byId = new Map(current.map((field) => [field.id, field]))
  const fields: StoredField[] = []
  for (const [index, item] of raw.entries()) {
    const field = readField(item, byId, allow)
    if (!field.ok) return fail(`${index + 1} ${field.error}`)
    fields.push(field.value)
  }
  if (new Set(fields.map((field) => field.id)).size !== fields.length) return fail('has the same field twice')
  return { ok: true, value: fields }
}
