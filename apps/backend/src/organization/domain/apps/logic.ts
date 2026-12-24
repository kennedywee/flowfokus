import type { Schemas } from '@flowfokus/api'
import { Schema } from 'effect'
import { checkValues } from '../forms/values.ts'
import { fitsFilter, isEventStart } from '../objects/logic.ts'
import { toStoredFields } from './fields.ts'
import { add, AppFilter, checkFilter, type Fields, findRepeats, key, list, type Problems, text } from './parts.ts'

type Field = Fields[number]
type Fact = Schemas['AppFactFill']['from']
type Automation = Schemas['AppAutomation']

const UNIQUE_KINDS: ReadonlySet<Field['kind']> = new Set(['text', 'number', 'date', 'choice', 'reference'])

export const AppRule = Schema.Union([
  Schema.Struct({ kind: Schema.Literal('unique'), field: key }),
  Schema.Struct({ kind: Schema.Literal('needed_when'), field: key, when: AppFilter }),
])

const AppSet = Schema.Struct({ field: key, value: Schema.NullOr(Schema.Union([Schema.String, Schema.Boolean])) })

export const AppAction = Schema.Struct({
  id: key,
  label: text(40),
  when: Schema.optionalKey(AppFilter),
  asks: list(key, 0, 10),
  sets: list(AppSet, 0, 10),
  code: Schema.optionalKey(Schema.Struct({ reads: list(Schema.Literals(['prices', 'members']), 0, 2), sets: list(key, 1, 10) })),
  sale: Schema.optionalKey(Schema.Struct({ member: key, price: key, sale: key })),
  updates: Schema.optionalKey(list(Schema.Struct({ record: key, field: key, from: key }), 0, 5)),
})

const picks = list(Schema.String.check(Schema.isUUID()), 1, 20)

const AppStart = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal('date'),
    field: key,
    days: Schema.Int.check(Schema.isBetween({ minimum: -365, maximum: 365 })),
  }),
  Schema.Struct({ kind: Schema.Literal('added') }),
  Schema.Struct({ kind: Schema.Literal('changed') }),
  Schema.Struct({
    kind: Schema.Literal('booking.confirmed'),
    programs: Schema.optionalKey(picks),
    first: Schema.optionalKey(Schema.Literal(true)),
  }),
  Schema.Struct({ kind: Schema.Literal('booking.cancelled'), programs: Schema.optionalKey(picks) }),
  Schema.Struct({ kind: Schema.Literal('sale.paid'), products: Schema.optionalKey(picks) }),
])

const FACTS = {
  member: { kinds: ['reference'], target: 'member' },
  program: { kinds: ['reference'], target: 'program' },
  sale: { kinds: ['reference'], target: 'sale' },
  member_name: { kinds: ['text', 'long_text'] },
  program_name: { kinds: ['text', 'long_text'] },
  session_date: { kinds: ['date'] },
} as const satisfies Record<Fact, { kinds: readonly Field['kind'][]; target?: Field['reference_target'] }>
const BOOKING_FACTS: readonly Fact[] = ['member', 'program', 'member_name', 'program_name', 'session_date']
const SALE_FACTS: readonly Fact[] = ['member', 'sale', 'member_name']

export const AppRequest = Schema.Struct({ label: text(40), asks: list(key, 0, 20), sets: list(AppSet, 0, 20) })

export const AppFill = Schema.Union([
  Schema.Struct({ field: key, value: Schema.Union([Schema.String, Schema.Finite, Schema.Boolean]) }),
  Schema.Struct({ field: key, from: Schema.Literals(Object.keys(FACTS) as Fact[]) }),
])

export const AppAutomation = Schema.Struct({
  id: key,
  start: AppStart,
  action: Schema.optionalKey(key),
  match: Schema.optionalKey(key),
  adds: Schema.optionalKey(list(AppFill, 1, 20)),
})

function setProblem(field: Field | undefined, value: Schemas['AppSet']['value']): string | null {
  if (!field) return 'is not a field of the object'
  if (value === null) return field.required ? 'cannot empty a required field' : null
  switch (field.kind) {
    case 'choice':
      return field.options.some((option) => option === value) ? null : 'does not fit the field'
    case 'checkbox':
      if (typeof value !== 'boolean') return 'does not fit the field'
      return field.required && !value ? 'cannot untick a required field' : null
    case 'date':
      return value === 'today' ? null : 'can only be today or empty'
    case 'text':
    case 'long_text':
    case 'number':
    case 'choices':
    case 'reference':
      return 'can only be empty for this kind of field'
  }
}

function checkRules(fields: Fields, rules: readonly Schemas['AppRule'][], path: string, problems: Problems): void {
  for (const [index, rule] of rules.entries()) {
    const field = fields.find(({ id }) => id === rule.field)
    if (!field) add(problems, `${path}.${index}.field`, 'is not a field of the object')
    else if (rule.kind === 'unique' ? !UNIQUE_KINDS.has(field.kind) : field.kind === 'checkbox') {
      add(problems, `${path}.${index}.field`, 'is a kind of field that this rule cannot use')
    }
    if (rule.kind === 'needed_when') checkFilter(fields, rule.when, `${path}.${index}.when`, problems)
  }
  for (const index of findRepeats(rules.map((rule) => JSON.stringify(rule)))) add(problems, `${path}.${index}`, 'is used twice')
}

function checkSale(
  fields: Fields,
  sale: Schemas['AppActionSale'],
  changed: readonly string[],
  path: string,
  problems: Problems,
): void {
  for (const part of ['member', 'price', 'sale'] as const) {
    if (fields.find(({ id }) => id === sale[part])?.reference_target !== part) {
      add(problems, `${path}.${part}`, `is not a field that points at a ${part}`)
    }
  }
  if (changed.includes(sale.sale)) add(problems, `${path}.sale`, 'is set by the action itself')
}

export function checkUpdates({ objects, record_fields: added = {} }: Schemas['AppManifest'], problems: Problems): void {
  for (const [o, { fields, actions = [] }] of objects.entries()) {
    for (const [a, { updates = [] }] of actions.entries()) {
      for (const [index, { record, field, from }] of updates.entries()) {
        const path = `objects.${o}.actions.${a}.updates.${index}`
        const target = fields.find(({ id }) => id === record)?.reference_target
        const source = fields.find(({ id }) => id === from)
        if (target !== 'member' && target !== 'program' && target !== 'sale') {
          add(problems, `${path}.record`, 'is not a field that points at a member, a program, or a sale')
          continue
        }
        const changed = added[target]?.find(({ id }) => id === field)
        if (!changed) add(problems, `${path}.field`, `is not a field that the app adds to a ${target}`)
        if (!source) add(problems, `${path}.from`, 'is not a field of the object')
        if (!changed || !source) continue
        const fits = changed.kind === source.kind && changed.reference_target === source.reference_target
        if (!fits || source.options.some((option) => !changed.options.includes(option))) {
          add(problems, `${path}.from`, `does not fit ${changed.label}`)
        }
        if (changed.required && !source.required) add(problems, `${path}.from`, `can be empty, but ${changed.label} is required`)
      }
    }
  }
}

function checkActions(fields: Fields, actions: readonly Schemas['AppAction'][], path: string, problems: Problems): void {
  for (const index of findRepeats(actions.map(({ id }) => id))) add(problems, `${path}.${index}.id`, 'is used twice')
  for (const [a, { when, asks, sets, code, sale, updates = [] }] of actions.entries()) {
    const at = `${path}.${a}`
    if (when) checkFilter(fields, when, `${at}.when`, problems)
    if (sale) checkSale(fields, sale, [...asks, ...sets.map(({ field }) => field), ...(code?.sets ?? [])], `${at}.sale`, problems)
    if (asks.length + sets.length + updates.length === 0 && !code && !sale) add(problems, at, 'changes nothing')
    for (const [index, id] of asks.entries()) {
      if (!fields.some((field) => field.id === id)) add(problems, `${at}.asks.${index}`, 'is not a field of the object')
    }
    for (const [index, { field: id, value }] of sets.entries()) {
      const problem = setProblem(fields.find((field) => field.id === id), value)
      if (problem) add(problems, `${at}.sets.${index}`, problem)
    }
    for (const [index, id] of (code?.sets ?? []).entries()) {
      if (!fields.some((field) => field.id === id)) add(problems, `${at}.code.sets.${index}`, 'is not a field of the object')
    }
    const used = [...asks, ...sets.map(({ field }) => field), ...(code?.sets ?? [])]
    for (const index of findRepeats(used)) {
      const past = index - asks.length
      const place = past < 0 ? `asks.${index}` : past < sets.length ? `sets.${past}` : `code.sets.${past - sets.length}`
      add(problems, `${at}.${place}`, 'uses a field twice')
    }
  }
}

function fillProblem(field: Field, fill: Schemas['AppFill'], facts: readonly Fact[]): string | null {
  if ('from' in fill) {
    if (!facts.includes(fill.from)) return 'is not known when this starts'
    const { kinds, target }: { kinds: readonly Field['kind'][]; target?: Field['reference_target'] } = FACTS[fill.from]
    return kinds.includes(field.kind) && field.reference_target === target ? null : 'does not fit the field'
  }
  const { value } = fill
  if (field.kind === 'choices' || field.kind === 'reference') return 'cannot be a fixed value for this kind of field'
  if (field.kind === 'date') return value === 'today' ? null : 'can only be today'
  return checkValues(toStoredFields([field]), { [field.id]: value }).values[field.id] === undefined ? 'does not fit the field' : null
}

export function checkAdds(
  { fields, rules = [] }: Pick<Schemas['AppObject'], 'fields' | 'rules'>,
  adds: readonly Schemas['AppFill'][],
  facts: readonly Fact[],
  path: string,
  problems: Problems,
): void {
  for (const index of findRepeats(adds.map(({ field }) => field))) add(problems, `${path}.${index}.field`, 'is used twice')
  for (const [index, fill] of adds.entries()) {
    const field = fields.find(({ id }) => id === fill.field)
    const problem = field ? fillProblem(field, fill, facts) : 'is not a field of the object'
    if (problem) add(problems, `${path}.${index}`, problem)
  }
  const filled = adds.map(({ field }) => field)
  checkFilled({ fields, rules }, filled, adds.flatMap((fill) => ('value' in fill ? [[fill.field, fill.value]] : [])), path, problems)
}

function checkFilled(
  { fields, rules = [] }: Pick<Schemas['AppObject'], 'fields' | 'rules'>,
  filled: readonly string[],
  fixed: readonly [string, string | number | boolean][],
  path: string,
  problems: Problems,
): void {
  const values = Object.fromEntries(fixed)
  const needed = rules.flatMap((rule) => (rule.kind === 'needed_when' && fitsFilter(rule.when, values) ? [rule.field] : []))
  for (const { id, label, required } of fields) {
    if (!filled.includes(id) && (required || needed.includes(id))) add(problems, path, `needs a value for ${label}`)
  }
}

export function checkRequest(
  object: Schemas['AppObject'],
  { member_field, asks, sets }: Schemas['AppRequest'] & { member_field: string },
  path: string,
  problems: Problems,
): void {
  for (const [index, id] of asks.entries()) {
    if (!object.fields.some((field) => field.id === id)) add(problems, `${path}.asks.${index}`, 'is not a field of the object')
  }
  for (const [index, { field: id, value }] of sets.entries()) {
    const problem = setProblem(object.fields.find((field) => field.id === id), value)
    if (problem) add(problems, `${path}.sets.${index}`, problem)
  }
  const used = [member_field, ...asks, ...sets.map(({ field }) => field)]
  for (const index of findRepeats(used)) {
    const place = index <= asks.length ? `asks.${index - 1}` : `sets.${index - 1 - asks.length}`
    add(problems, `${path}.${place}`, 'uses a field twice')
  }
  const fixed = sets.flatMap(({ field, value }): [string, string | boolean][] => (value === null ? [] : [[field, value]]))
  checkFilled(object, [member_field, ...asks, ...fixed.map(([field]) => field)], fixed, path, problems)
}

function checkEventAutomation(object: Schemas['AppObject'], automation: Automation, at: string, problems: Problems): void {
  const { start, action, match, adds } = automation
  if (!isEventStart(start)) {
    if (adds) add(problems, `${at}.adds`, 'needs a start on a booking or a sale')
    if (match !== undefined) add(problems, `${at}.match`, 'needs a start on a booking or a sale')
    return
  }
  const chosen = (start.kind === 'sale.paid' ? start.products : start.programs) ?? []
  for (const index of findRepeats(chosen)) {
    add(problems, `${at}.start.${start.kind === 'sale.paid' ? 'products' : 'programs'}.${index}`, 'is used twice')
  }
  if (adds) {
    if (match !== undefined) add(problems, `${at}.match`, 'cannot be used with adds')
    checkAdds(object, adds, start.kind === 'sale.paid' ? SALE_FACTS : BOOKING_FACTS, `${at}.adds`, problems)
  }
  if (action === undefined) return
  const other = start.kind === 'sale.paid' ? 'sale' : 'program'
  const target = object.fields.find(({ id }) => id === match)?.reference_target
  if (target !== 'member' && target !== other) add(problems, `${at}.match`, `is not a field that points at a member or a ${other}`)
}

function checkAutomations(
  object: Schemas['AppObject'],
  path: string,
  problems: Problems,
): void {
  const { fields, actions = [], automations = [] } = object
  for (const index of findRepeats(automations.map(({ id }) => id))) add(problems, `${path}.${index}.id`, 'is used twice')
  const uses = automations.map(({ start, action, match, adds }) => JSON.stringify([start, action, match, adds]))
  for (const index of findRepeats(uses)) add(problems, `${path}.${index}`, 'is used twice')
  for (const [index, automation] of automations.entries()) {
    const { start, action: id, adds } = automation
    const at = `${path}.${index}`
    checkEventAutomation(object, automation, at, problems)
    if (start.kind === 'date' && fields.find((field) => field.id === start.field)?.kind !== 'date') {
      add(problems, `${at}.start.field`, 'is not a date field of the object')
    }
    if ((id === undefined) === (adds === undefined)) add(problems, at, 'needs either an action or an entry to add')
    if (id === undefined) continue
    const action = actions.find((candidate) => candidate.id === id)
    if (!action) add(problems, `${at}.action`, 'is not an action of the object')
    else if (action.asks.length > 0) add(problems, `${at}.action`, 'asks for an answer, so a person must run it')
    else if (action.code) add(problems, `${at}.action`, 'runs code, so a person must run it')
    else if (action.sale) add(problems, `${at}.action`, 'creates a sale, so a person must run it')
    else if (action.updates?.length) add(problems, `${at}.action`, 'changes another record, so a person must run it')
  }
}

export function checkLogic(object: Schemas['AppObject'], path: string, problems: Problems): void {
  const { fields, rules = [], actions = [] } = object
  checkRules(fields, rules, `${path}.rules`, problems)
  checkActions(fields, actions, `${path}.actions`, problems)
  checkAutomations(object, `${path}.automations`, problems)
}
