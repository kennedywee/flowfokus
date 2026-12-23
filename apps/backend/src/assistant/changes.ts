import { changeText, formatMoney, type Schemas } from '@flowfokus/api'
import type { StaffAction } from '@flowfokus/api/staff-actions'
import { Predicate } from 'effect'
import type { StaffAnswer, StaffRequest } from '../gateway/as-staff.ts'
import { checkValue, isChoice, isUuid, type Params, pathOf, type Problems, readsAbove } from './actions.ts'
import { isMoment, isMoney, showMoment } from './records.ts'

type Fact = Schemas['AssistantChange']['facts'][number]
export type Prepared = Pick<Schemas['AssistantChange'], 'title' | 'facts' | 'destructive'> & {
  request: Required<Omit<StaffRequest, 'body'>> & { body: string | null }
}

interface Known {
  name: string
  record: Record<string, unknown>
}
interface Gym {
  currency: string
  timezone: string
}

const DESTRUCTIVE = /\/(archive|cancel|void|revoke|refunds|discard|restore)$/
const OWN_NAME = ['name', 'display_name', 'attendee_name', 'number', 'label', 'title', 'email'] as const
const PLUMBING = new Set(['updated_at', 'revision'])
// WHY: A price, a payment, or a variant says little without the record that holds it.
const PARTS = new Set(['variants', 'prices', 'payments', 'tickets', 'line_items'])

const recordOf = (value: unknown) => (Predicate.isObject(value) && !Array.isArray(value) ? (value as Record<string, unknown>) : null)
const textAt = (record: Record<string, unknown> | null, key: string) => (Predicate.isString(record?.[key]) && record[key] ? record[key] : null)

function nameRecord(record: Record<string, unknown>, holder: string | null, { currency, timezone }: Gym): string | null {
  const own = OWN_NAME.map((key) => textAt(record, key)).find(Boolean)
  const money = Predicate.isNumber(record.amount_minor) ? formatMoney(record.amount_minor, textAt(record, 'currency') ?? currency) : null
  const parts = [
    holder,
    textAt(record, 'product'),
    textAt(record, 'variant'),
    own,
    textAt(recordOf(record.program), 'name'),
    money,
    textAt(record, 'starts_at') && !own ? showMoment(String(record.starts_at), timezone) : null,
  ].filter(Predicate.isString)
  return [...new Set(parts)].join(' · ') || null
}

function collect(value: unknown, gym: Gym, known: Map<string, Known>, holder: string | null = null, key = '') {
  if (Array.isArray(value)) return value.forEach((item) => collect(item, gym, known, holder, key))
  const record = recordOf(value)
  if (!record) return
  const name = nameRecord(record, PARTS.has(key) ? holder : null, gym) ?? holder
  if (Predicate.isString(record.id) && name && !known.has(record.id)) known.set(record.id, { name, record })
  for (const [inner, child] of Object.entries(record)) {
    const heldName = inner.endsWith('_id') ? textAt(record, inner.replace(/_id$/, '_name')) : null
    if (Predicate.isString(child) && heldName && !known.has(child)) known.set(child, { name: heldName, record: {} })
  }
  for (const [inner, child] of Object.entries(record)) collect(child, gym, known, name, inner)
}

function idsIn(value: unknown, path: string, found = new Map<string, string>()): Map<string, string> {
  if (isUuid(value)) found.set(value, path)
  else if (Array.isArray(value)) value.forEach((item, index) => idsIn(item, `${path}.${index}`, found))
  else {
    for (const [key, inner] of Object.entries(recordOf(value) ?? {})) {
      if (isUuid(key)) found.set(key, `${path}.${key}`)
      idsIn(inner, `${path}.${key}`, found)
    }
  }
  return found
}

const inWords = (code: string) => {
  const words = code.replaceAll(/[_-]/g, ' ')
  return words.charAt(0).toUpperCase() + words.slice(1)
}

const labelOf = (key: string, known: ReadonlyMap<string, Known>) => {
  const name = isUuid(key) ? known.get(key)?.name : null
  if (name) return name
  return inWords(key.replace(/_(id|ids|minor|days|minutes)$/, ''))
}

function show(key: string, value: unknown, gym: Gym, known: ReadonlyMap<string, Known>): string {
  if (value === null || value === undefined || value === '') return 'None'
  if (Predicate.isBoolean(value)) return value ? 'Yes' : 'No'
  if (Predicate.isNumber(value)) {
    const unit = /_(day|minute)s$/.exec(key)?.[1]
    if (unit) return `${value} ${unit}${value === 1 ? '' : 's'}`
    return isMoney(key) ? formatMoney(value, gym.currency) : String(value)
  }
  if (Predicate.isString(value)) return (isUuid(value) && known.get(value)?.name) || (isMoment(value) ? showMoment(value, gym.timezone) : isChoice(key, value) ? inWords(value) : value)
  if (Array.isArray(value)) {
    if (value.length === 0) return 'None'
    return value.map((item) => show(key, item, gym, known)).join(value.some(Predicate.isObject) ? '\n' : ', ')
  }
  return Object.entries(value)
    .filter(([inner, item]) => inner !== 'id' || isUuid(item))
    .map(([inner, item]) => {
      const text = show(inner, item, gym, known)
      return inner === 'id' || recordOf(item) ? text : `${labelOf(inner, known)}: ${text}`
    })
    .join(', ')
}

// WHY: A new amount or length ends every live price of the variant, and a price without a label is named after its length.
function priceFacts(price: Record<string, unknown>, held: unknown, gym: Gym, known: ReadonlyMap<string, Known>): Fact[] {
  const live = (Array.isArray(held) ? held.map(recordOf) : []).filter((item) => item && !textAt(item, 'archived_at'))
  const current = live.find((item) => item?.available) ?? live[0] ?? null
  const label = textAt(price, 'label')?.trim()
  if (current && current.amount_minor === price.amount_minor && current.duration_days === price.duration_days) {
    return factsOf(label ? { label } : {}, current, gym, known)
  }
  const others = live.flatMap((item) => (item && item !== current ? [nameRecord(item, null, gym)] : []))
  return [
    ...factsOf({ ...price, label: label || `${Number(price.duration_days)} days` }, current, gym, known),
    ...(others.length > 0 ? [{ label: 'Other prices that end', value: others.join('\n'), before: null }] : []),
  ]
}

// WHY: A variant that is left out stays as it is, so the card shows only what changes in the ones that are sent.
function variantFacts(variants: readonly unknown[], current: unknown, gym: Gym, known: ReadonlyMap<string, Known>): Fact[] {
  const held = Array.isArray(current) ? current.map(recordOf) : []
  return variants.flatMap((item): Fact[] => {
    const { id, price, ...change } = recordOf(item) ?? {}
    const before = held.find((variant) => variant?.id === id)
    if (!before) return [{ label: id ? 'Variant' : 'New variant', value: show('variants', item, gym, known), before: null }]
    const name = held.length > 1 ? textAt(before, 'name') : null
    const newPrice = recordOf(price)
    const facts = [...factsOf(change, before, gym, known), ...(newPrice ? priceFacts(newPrice, before.prices, gym, known) : [])]
    return facts.map((fact) => (name ? { ...fact, label: `${name} · ${fact.label}` } : fact))
  })
}

function factsOf(
  body: Record<string, unknown>,
  current: Record<string, unknown> | null,
  gym: Gym,
  known: ReadonlyMap<string, Known>,
): Fact[] {
  return Object.entries(body).flatMap(([key, value]): Fact[] => {
    if (PLUMBING.has(key)) return []
    const inner = recordOf(value)
    if (inner) return factsOf(inner, recordOf(current?.[key]), gym, known)
    if (key === 'variants' && Array.isArray(value)) return variantFacts(value, current?.[key], gym, known)
    const text = show(key, value, gym, known)
    const before = current && key in current && !Array.isArray(value) ? show(key, current[key], gym, known) : null
    return before === text ? [] : [{ label: labelOf(key, known), value: text, before }]
  })
}

// WHY: The name of an app does not say what goes live, so the card lists it. The revision ties the list to what is applied.
async function draftFacts(id: string, revision: unknown, read: (path: string) => Promise<StaffAnswer>): Promise<Fact[] | string> {
  const answer = await read(`/staff/apps/${id}`)
  if (!answer.ok) return answer.message
  const { app, draft, changes } = answer.data as Schemas['AppDetail']
  if (!draft) return 'This app has no draft to make live.'
  if (app.revision !== revision) return `The app is at revision ${app.revision} now. Read it again with get_app.`
  return [{ label: 'Changes', value: changes.map(changeText).join('\n') || 'None', before: null }]
}

const singular = (word: string) => labelOf(word.replace(/ies$/, 'y').replace(/s$/, ''), new Map())

export async function prepareChange({
  action,
  params,
  body,
  reads,
  timezone,
  read,
}: {
  action: StaffAction
  params: Params
  body: Record<string, unknown> | null
  reads: readonly string[]
  timezone: string
  read: (path: string) => Promise<StaffAnswer>
}): Promise<{ ok: true; change: Prepared } | { ok: false; problems: Problems }> {
  const problems: Problems = {}
  const path = pathOf(action, params, problems)
  if (action.body && (body || action.body_required)) checkValue(action.body, body ?? undefined, '', problems)
  else if (!action.body && body && Object.keys(body).length > 0) problems.body = ['This action takes no body.']
  if (Object.keys(problems).length > 0) return { ok: false, problems }

  const organization = await read('/staff/organization')
  const gymRecord = organization.ok ? recordOf(organization.data) : null
  const gym: Gym = { currency: textAt(gymRecord, 'currency') ?? 'USD', timezone }
  const known = new Map<string, Known>()
  collect(gymRecord, gym, known)

  const wanted = new Map([...idsIn(params, 'params'), ...idsIn(body, 'body')])
  const target = [...idsIn(params, 'params').keys()].at(-1)
  const changes = action.method === 'PATCH' || action.method === 'PUT'
  let current: Record<string, unknown> | null = null
  const above = readsAbove(path)
  for (const source of new Set([...above, ...reads])) {
    const holdsCurrent = changes && source === path
    if (!holdsCurrent && [...wanted.keys()].every((id) => known.has(id))) break
    const answer = await read(source)
    // WHY: An id can be real and still not fit here, such as an app's id in place of its object's id.
    if (!answer.ok && above.includes(source) && target && source.split('/').some(isUuid)) {
      return { ok: false, problems: { params: [`${source}: ${answer.message} Check that each id is of the right kind.`] } }
    }
    if (!answer.ok) continue
    if (holdsCurrent) current = recordOf(answer.data)
    collect(answer.data, gym, known)
  }
  // WHY: The person confirms names, not ids. An id without a name may also be one that the model made up.
  for (const [id, place] of wanted) if (!known.has(id)) problems[place] = [`Read the record with the id ${id} first, then try again.`]
  if (Object.keys(problems).length > 0) return { ok: false, problems }

  const draft = action.id === 'applyStaffApp' ? await draftFacts(String(params.id), body?.revision, read) : []
  if (Predicate.isString(draft)) return { ok: false, problems: { body: [draft] } }

  const segments = action.path.split('/')
  const places = action.params.filter((param) => param.in === 'path').flatMap(({ name }): Fact[] => {
    const value = String(params[name])
    const index = segments.indexOf(`{${name}}`)
    // WHY: In /screen-fields/{screen}/{id}, the screen says what kind of record the id is, so it is the label.
    if (segments[index + 1]?.startsWith('{')) return []
    const holder = segments[index - 1] ?? name
    const kind = /^\{(.+)\}$/.exec(holder)?.[1]
    return [{ label: kind ? inWords(String(params[kind])) : singular(holder), value: known.get(value)?.name ?? value, before: null }]
  })
  if (changes && target) current ??= known.get(target)?.record ?? null
  const facts = [...factsOf(body ?? {}, current, gym, known), ...draft]
  if (changes && facts.length === 0) return { ok: false, problems: { body: ['This changes nothing. The record already has these values.'] } }
  return {
    ok: true,
    change: {
      title: action.summary.replace(/\s*Needs .*$/, '').replace(/\.$/, ''),
      facts: [...places, ...facts],
      destructive: action.method === 'DELETE' || DESTRUCTIVE.test(action.path),
      request: { method: action.method, path, body: body && JSON.stringify(body), key: `assistant-${crypto.randomUUID()}` },
    },
  }
}
