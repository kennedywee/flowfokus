import type { Schemas } from '@flowfokus/api'
import type { StaffAction } from '@flowfokus/api/staff-actions'
import { Exit, Predicate, Schema } from 'effect'
import type { AskAsStaff, StaffAnswer } from '../gateway/as-staff.ts'
import { objectSchema } from '../organization/domain/apps/define-tool.ts'
import { shapeProblems } from '../organization/domain/apps/manifest.ts'
import type { OpenedPage } from '../organization/domain/apps/page-tools.ts'
import { CHANGES, describeAction, isUuid, type Params, pathOf, type Problems, READS } from './actions.ts'
import { type Prepared, prepareChange } from './changes.ts'
import { fieldsOf, FILTER_TESTS, filterRows, fitRows, isTooLarge, prune, totalRows, unknownFields } from './records.ts'

interface Setting {
  ask: AskAsStaff
  timezone: string
  reads: readonly string[]
}

type Refusal = { ok: false; message: string; details: Problems }
type Outcome =
  | Refusal
  | { ok: true; data: unknown; read?: string; page?: OpenedPage; change?: Prepared }

export interface RecordTool {
  name: string
  description: string
  parameters: object
  run: (input: unknown, setting: Setting) => Promise<Outcome>
}

// WHY: A list gives up to 200 records at a time. A total over the first page only would be wrong.
const PAGED_FROM = 100
const MAX_PAGES = 60

const refuse = (message: string, details: Problems = {}): Refusal => ({ ok: false, message, details })

const refuseFields = (unknown: readonly string[], rows: readonly unknown[]) =>
  refuse(`No record has the field ${unknown.join(', ')}. The fields are ${fieldsOf(rows).join(', ')}.`)

function defineRecordTool<S extends Schema.Decoder<object>>(tool: {
  name: string
  description: string
  input: S
  run: (input: S['Type'], setting: Setting) => Promise<Outcome>
}): RecordTool {
  const decode = Schema.decodeUnknownExit(tool.input, { errors: 'all', onExcessProperty: 'error' })
  return {
    name: tool.name,
    description: tool.description,
    parameters: objectSchema(tool.input),
    run: async (input, setting) => {
      const decoded = decode(input)
      return Exit.isSuccess(decoded)
        ? tool.run(decoded.value, setting)
        : refuse(`The input of ${tool.name} is invalid.`, shapeProblems(decoded.cause, 'input'))
    },
  }
}

const ParamsInput = Schema.Record(Schema.String, Schema.Union([Schema.String, Schema.Number, Schema.Boolean]))
const WhereInput = Schema.Array(
  Schema.Struct({
    field: Schema.String,
    test: Schema.Literals(FILTER_TESTS),
    value: Schema.optionalKey(Schema.Union([Schema.String, Schema.Number, Schema.Boolean])),
  }),
)
const readInput = {
  action: Schema.String,
  params: Schema.optionalKey(ParamsInput),
  list: Schema.optionalKey(Schema.String),
  where: Schema.optionalKey(WhereInput),
}
const READ_HELP =
  'params holds the ids and filters that the action takes. where keeps the records that pass every test. field is a field of a record, with dots for a field inside it, such as member.name. from and to include the value. A date is a day of the business, such as 2026-01-31. When the answer is one record that holds a list, list names that list.'

const find = (actions: readonly StaffAction[], id: string) => actions.find((action) => action.id === id)

type Loaded = { data: unknown; path: string; complete: boolean }

async function load(ask: AskAsStaff, action: StaffAction, params: Params): Promise<{ ok: true; loaded: Loaded } | Extract<StaffAnswer, { ok: false }>> {
  const problems: Problems = {}
  const path = pathOf(action, params, problems)
  if (Object.keys(problems).length > 0) return { ok: false, message: 'The params are invalid.', details: problems }
  const first = await ask({ method: 'GET', path })
  if (!first.ok) return first
  const paged = action.params.some(({ name }) => name === 'offset') && params.offset === undefined
  if (!paged || !Array.isArray(first.data) || first.data.length < PAGED_FROM) {
    return { ok: true, loaded: { data: first.data, path, complete: true } }
  }
  const rows: unknown[] = [...(first.data as unknown[])]
  const size = rows.length
  for (let page = 1; page < MAX_PAGES; page += 1) {
    const next = await ask({ method: 'GET', path: pathOf(action, { ...params, offset: rows.length }, problems) })
    if (!next.ok) return next
    const more = next.data as unknown[]
    rows.push(...more)
    if (more.length < size) return { ok: true, loaded: { data: rows, path, complete: true } }
  }
  return { ok: true, loaded: { data: rows, path, complete: false } }
}

const INCOMPLETE = { incomplete: 'There are older records that this does not count. Tell the person.' }

async function loadRows(input: { action: string; params?: Params; list?: string; where?: typeof WhereInput.Type }, { ask, timezone }: Setting) {
  const action = find(READS, input.action)
  if (!action) return refuse(`${input.action} is not an action that reads records.`)
  const answer = await load(ask, action, input.params ?? {})
  if (!answer.ok) return refuse(answer.message, answer.details)
  const { data, path, complete } = answer.loaded
  const held = input.list && Predicate.isObject(data) && !Array.isArray(data) ? (data as Record<string, unknown>)[input.list] : data
  if (!Array.isArray(held)) return { ok: true as const, data, path, complete, rows: null }
  const where = input.where ?? []
  const unknown = unknownFields(held, where.map(({ field }) => field))
  if (unknown.length > 0) return refuseFields(unknown, held)
  return { ok: true as const, data, path, complete, rows: filterRows(held, where, timezone), all: held as unknown[] }
}

const RECORD_PAGES = {
  member: 'getStaffMember',
  sale: 'getStaffSale',
  program: 'getStaffProgram',
  session: 'getStaffOccurrence',
  product: 'listStaffProducts',
} as const

function readBody(body: unknown): Record<string, unknown> | null | undefined {
  if (body === undefined || body === null) return null
  let value: unknown = body
  if (Predicate.isString(body)) {
    try {
      value = JSON.parse(body) as unknown
    } catch {
      return undefined
    }
  }
  return Predicate.isObject(value) && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined
}

// WHY: The answer stays in the chat below the card, also after the person confirmed or dismissed it.
const CARD_NOTE =
  'The person already sees a card with these facts and its Confirm and Dismiss buttons. Do not mention the card, confirming, or being ready. In one sentence, start with "Here is", such as "Here is the cash payment for sale #1007." Then name only what the card does not show, such as the next step.'

export const RECORD_TOOLS: readonly RecordTool[] = [
  defineRecordTool({
    name: 'read_records',
    description: `Reads records of the business. ${READ_HELP} A long list is cut: total counts every record that passes, and shown counts the ones you see.`,
    input: Schema.Struct(readInput),
    run: async (input, setting) => {
      const found = await loadRows(input, setting)
      if (!found.ok) return found
      const { data, path, complete, rows } = found
      if (rows) return { ok: true, read: path, data: { ...fitRows(rows, setting.timezone), ...(!complete && INCOMPLETE) } }
      const shown = prune(data, setting.timezone)
      return isTooLarge(shown) ? refuse('This record is too large. Use list to read one of its lists.') : { ok: true, read: path, data: shown }
    },
  }),
  defineRecordTool({
    name: 'total_records',
    description: `Counts and adds up records of the business. Always use it for a total, a count, or a comparison; never add up numbers yourself. ${READ_HELP} count is the number of records. sum names number fields to add up. For money by payment method or by the day it came in, sum payments.amount_minor. group_by names a field, and gives a total for each of its values. A date is grouped by day, or by month when period is month.`,
    input: Schema.Struct({
      ...readInput,
      sum: Schema.optionalKey(Schema.Array(Schema.String)),
      group_by: Schema.optionalKey(Schema.String),
      period: Schema.optionalKey(Schema.Literals(['day', 'month'])),
    }),
    run: async ({ sum = [], group_by: groupBy, period = 'day', ...input }, setting) => {
      const found = await loadRows(input, setting)
      if (!found.ok) return found
      if (!found.rows) return refuse('This is one record, not a list. Use list to name one of its lists.')
      const unknown = unknownFields(found.all, [...sum, ...(groupBy ? [groupBy] : [])])
      if (unknown.length > 0) return refuseFields(unknown, found.all)
      const answer = totalRows(found.all, { where: input.where ?? [], sum, groupBy, period, timezone: setting.timezone })
      if (!answer.ok) return refuse(answer.problem)
      return { ok: true, read: found.path, data: { ...answer.totals, ...(!found.complete && INCOMPLETE) } }
    },
  }),
  defineRecordTool({
    name: 'open_record',
    description: 'Shows the page of one record to the person. Take record_id from a record that you read.',
    input: Schema.Struct({ page: Schema.Literals(['member', 'sale', 'program', 'product', 'session']), record_id: Schema.String }),
    run: async ({ page, record_id }, { ask }) => {
      const action = find(READS, RECORD_PAGES[page])
      if (!action || !isUuid(record_id)) return refuse('record_id must be an id that a read returned.')
      const answer = await load(ask, action, action.path.includes('{') ? { id: record_id } : {})
      if (!answer.ok) return refuse(answer.message, answer.details)
      const { data } = answer.loaded
      if (Array.isArray(data) && !data.some((record: { id?: string }) => record.id === record_id)) return refuse('The record was not found.')
      return { ok: true, page: { page, record_id }, data: { opened: page } }
    },
  }),
  defineRecordTool({
    name: 'open_app_page',
    description: 'Shows a page of a live app of the business to the person, such as Lockers. page is its title. When it is not found, the answer names the pages there are.',
    input: Schema.Struct({ page: Schema.String }),
    run: async ({ page }, { ask }) => {
      const answer = await ask({ method: 'GET', path: '/staff/organization' })
      if (!answer.ok) return refuse(answer.message, answer.details)
      const { apps = [], actor } = answer.data as Schemas['StaffOrganization']
      if (!actor.permissions.includes('members:read')) return refuse('The person may not open the pages of apps.')
      const pages = apps.flatMap((app) => app.pages.map(({ slug, title }) => ({ app: app.slug, slug, title, full: `${app.name}: ${title}` })))
      const wanted = page.trim().toLowerCase()
      const found = pages.filter(({ slug, title, full }) => [slug, title, full].some((text) => text.toLowerCase() === wanted))
      const [match] = found
      if (!match || found.length > 1) {
        const names = pages.map(({ full }) => full).join(', ') || 'none'
        return refuse(`${match ? 'More than one page has' : 'No page has'} this title. The pages are: ${names}.`)
      }
      return { ok: true, page: { page: 'app_page', app_slug: match.app, page_slug: match.slug }, data: { opened: match.full } }
    },
  }),
  defineRecordTool({
    name: 'describe_action',
    description: 'Shows what a change needs: its params, its body, and its rules. Call it before propose_change.',
    input: Schema.Struct({ action: Schema.String }),
    run: async ({ action: id }) => {
      const action = find(CHANGES, id) ?? find(READS, id)
      return action ? { ok: true, data: describeAction(action) } : refuse(`${id} is not an action.`)
    },
  }),
  defineRecordTool({
    name: 'propose_change',
    description:
      'Prepares one change to the records of the business, and shows it to the person with a Confirm button. Nothing changes until they confirm. Read every record that the change names first. Leave out what the person did not ask to change.',
    input: Schema.Struct({ action: Schema.String, params: Schema.optionalKey(ParamsInput), body: Schema.optionalKey(Schema.Unknown) }),
    run: async ({ action: id, params = {}, body }, { ask, timezone, reads }) => {
      const action = find(CHANGES, id)
      if (!action) return refuse(`${id} is not a change you can prepare.`)
      const fields = readBody(body)
      if (fields === undefined) return refuse('body must be an object.')
      const read = (path: string) => ask({ method: 'GET', path })
      const prepared = await prepareChange({ action, params, body: fields, reads, timezone, read })
      if (!prepared.ok) return refuse('The change would not work like this.', prepared.problems)
      const { title, facts } = prepared.change
      return { ok: true, change: prepared.change, data: { state: 'not made yet', title, facts, note: CARD_NOTE } }
    },
  }),
]
