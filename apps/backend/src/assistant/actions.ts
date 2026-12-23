import catalog, { type JsonSchema, type StaffAction } from '@flowfokus/api/staff-actions'
import { Predicate } from 'effect'

export type Problems = Record<string, string[]>
export type Params = Record<string, string | number | boolean>

// WHY: These have a page that the assistant fills in, or an app tool that checks the design first.
const DRAFTED = new Set(['createStaffProduct', 'createStaffForm', 'createStaffObject', 'createStaffProgram', 'createStaffApp', 'saveStaffAppDraft'])
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const isUuid = (value: unknown): value is string => Predicate.isString(value) && UUID.test(value)

export const READS = catalog.actions.filter(({ method }) => method === 'GET')
export const CHANGES = catalog.actions.filter(({ method, id }) => method !== 'GET' && !DRAFTED.has(id))

const lines = (actions: readonly StaffAction[]) =>
  actions.map(({ id, summary, params }) => `- ${id}(${params.map(({ name, required }) => (required ? name : `${name}?`)).join(', ')}): ${summary}`).join('\n')
export const ACTION_LIST = `Each action has its params in brackets. A ? marks one you can leave out.\n\nRecords you can read with read_records and total_records:\n${lines(READS)}\n\nChanges you can prepare with propose_change:\n${lines(CHANGES)}`

function reachable(schema: JsonSchema | null, found: Record<string, JsonSchema> = {}): Record<string, JsonSchema> {
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) return value.forEach(visit)
    if (!Predicate.isObject(value)) return
    const { $ref: name } = value as JsonSchema
    if (Predicate.isString(name) && !found[name] && catalog.schemas[name]) {
      found[name] = catalog.schemas[name]
      visit(found[name])
    }
    Object.values(value).forEach(visit)
  }
  visit(schema)
  return found
}

export const describeAction = ({ id, summary, description, params, body, body_required }: StaffAction) => ({
  action: id,
  summary,
  description,
  params,
  body,
  body_required,
  schemas: reachable(body),
})

function choicesIn(value: unknown, key = ''): string[] {
  if (Array.isArray(value)) return value.flatMap((item) => choicesIn(item, key))
  if (!Predicate.isObject(value)) return []
  const { $ref: name, enum: own, properties, ...rest } = value as JsonSchema
  const choices = own ?? catalog.schemas[name ?? '']?.enum ?? []
  return [
    ...choices.map((choice) => `${key}:${String(choice)}`),
    ...Object.entries(properties ?? {}).flatMap(([name, schema]) => choicesIn(schema, name)),
    ...Object.values(rest).flatMap((inner) => choicesIn(inner, key)),
  ]
}
const CHOICES = new Set(choicesIn(Object.values(catalog.schemas)))

export const isChoice = (key: string, value: string) => CHOICES.has(`${key}:${value}`)

const TYPE: Record<string, (value: unknown) => boolean> = {
  string: Predicate.isString,
  number: Predicate.isNumber,
  integer: Number.isInteger,
  boolean: Predicate.isBoolean,
  array: Array.isArray,
  object: (value) => Predicate.isObject(value) && !Array.isArray(value),
}

function add(problems: Problems, path: string, text: string) {
  ;(problems[path || 'body'] ??= []).push(text)
}

const matches = (schema: JsonSchema, value: unknown) => {
  const problems: Problems = {}
  checkValue(schema, value, '', problems)
  return Object.keys(problems).length === 0
}

function checkText(schema: JsonSchema, value: string, path: string, problems: Problems) {
  if (value.length < (schema.minLength ?? 0)) add(problems, path, `needs ${schema.minLength} or more characters`)
  if (value.length > (schema.maxLength ?? Infinity)) add(problems, path, `has more than ${schema.maxLength} characters`)
  if (schema.pattern && !new RegExp(schema.pattern).test(value)) add(problems, path, `must match ${schema.pattern}`)
  if (schema.format === 'uuid' && !isUuid(value)) add(problems, path, 'must be an id that a read returned')
}

function checkObject(schema: JsonSchema, value: Record<string, unknown>, path: string, problems: Problems) {
  const at = (key: string) => (path ? `${path}.${key}` : key)
  for (const key of schema.required ?? []) if (value[key] === undefined) add(problems, at(key), 'is needed')
  for (const [key, inner] of Object.entries(value)) {
    const known = schema.properties?.[key]
    if (known) checkValue(known, inner, at(key), problems)
    else if (schema.additionalProperties === false) add(problems, at(key), 'is not a field of this action')
    else if (Predicate.isObject(schema.additionalProperties)) checkValue(schema.additionalProperties as JsonSchema, inner, at(key), problems)
  }
}

export function checkValue(schema: JsonSchema, value: unknown, path: string, problems: Problems): void {
  if (value === null && schema.nullable) return
  if (schema.$ref) checkValue(catalog.schemas[schema.$ref] ?? {}, value, path, problems)
  for (const part of schema.allOf ?? []) checkValue(part, value, path, problems)
  const choices = schema.oneOf ?? schema.anyOf
  if (choices && !choices.some((choice) => matches(choice, value))) add(problems, path, 'fits none of the allowed shapes')
  if (schema.type && !TYPE[schema.type]?.(value)) return add(problems, path, `must be of type ${schema.type}`)
  if (schema.enum && !schema.enum.includes(value)) add(problems, path, `must be one of ${schema.enum.join(', ')}`)
  if (Predicate.isString(value)) checkText(schema, value, path, problems)
  if (Predicate.isNumber(value)) {
    if (value < (schema.minimum ?? -Infinity)) add(problems, path, `must be ${schema.minimum} or more`)
    if (value > (schema.maximum ?? Infinity)) add(problems, path, `must be ${schema.maximum} or less`)
  }
  if (Array.isArray(value)) {
    if (value.length < (schema.minItems ?? 0)) add(problems, path, `needs ${schema.minItems} or more items`)
    if (value.length > (schema.maxItems ?? Infinity)) add(problems, path, `has more than ${schema.maxItems} items`)
    value.forEach((item, index) => schema.items && checkValue(schema.items, item, `${path}.${index}`, problems))
  } else if (Predicate.isObject(value)) checkObject(schema, value as Record<string, unknown>, path, problems)
}

export function pathOf({ path, params: known }: StaffAction, params: Params, problems: Problems): string {
  for (const name of Object.keys(params)) {
    if (!known.some((param) => param.name === name)) add(problems, `params.${name}`, 'is not a parameter of this action')
  }
  const query = new URLSearchParams()
  let filled = path
  for (const { name, in: place, required, schema } of known) {
    const value = params[name]
    if (value === undefined) {
      if (required) add(problems, `params.${name}`, 'is needed')
      continue
    }
    const text = String(value)
    checkValue({ ...schema, type: undefined }, schema.type === 'string' ? text : value, `params.${name}`, problems)
    if (place === 'query') query.set(name, text)
    // WHY: A segment of dots would leave the path of this action.
    else if (/^\.*$/.test(text)) add(problems, `params.${name}`, 'is not a valid value')
    else filled = filled.replace(`{${name}}`, encodeURIComponent(text))
  }
  return query.size > 0 ? `${filled}?${query}` : filled
}

const segmentsOf = (path: string) => path.split('?')[0]!.split('/')

export function readsAbove(path: string): string[] {
  const parts = segmentsOf(path)
  return parts
    .map((_, index) => parts.slice(0, parts.length - index))
    .filter((above) =>
      READS.some(({ path: template, params }) => {
        const slots = segmentsOf(template)
        return (
          !params.some((param) => param.in === 'query' && param.required) &&
          slots.length === above.length &&
          slots.every((slot, index) => slot === above[index] || slot.startsWith('{'))
        )
      }),
    )
    .map((above) => above.join('/'))
}
