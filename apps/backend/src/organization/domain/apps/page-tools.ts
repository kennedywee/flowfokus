import type { Schemas } from '@flowfokus/api'
import { Effect, Schema } from 'effect'
import { apiError } from '../../../http/errors.ts'
import { readFields } from '../forms/fields.ts'
import { type AppTool, defineTool, requireNeeds, todayOf, type ToolNeeds } from './define-tool.ts'
import { add, findRepeats, list, type Problems, text } from './parts.ts'

export type OpenedPage = Omit<Schemas['AssistantDestination'], 'id'>

const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'] as const
const LIST_PAGES = ['calendar', 'members', 'sales', 'programs', 'products', 'forms', 'metaobjects', 'apps', 'automations'] as const
const PAGE_NEEDS: Record<(typeof LIST_PAGES)[number], ToolNeeds> = {
  calendar: { permission: 'programs:read' },
  members: { permission: 'members:read' },
  sales: { permission: 'purchases:read' },
  programs: { permission: 'programs:read' },
  products: { permission: 'products:read' },
  forms: { permission: 'members:read', feature: 'forms' },
  metaobjects: { permission: 'members:read', feature: 'objects' },
  apps: { permission: 'settings:manage', feature: 'apps' },
  automations: { permission: 'settings:manage', feature: 'apps' },
}
const FIELD_KINDS = ['text', 'long_text', 'number', 'date', 'choice', 'choices', 'checkbox'] as const

const wholeNumber = (minimum: number, maximum: number) => Schema.Int.check(Schema.isBetween({ minimum, maximum }))
const amount = Schema.String.check(Schema.isPattern(/^\d{1,9}(\.\d{1,3})?$/))
const programKind = Schema.Literals(['group_class', 'event', 'appointment'])

const field = <K extends string>(kinds: readonly K[]) => ({
  label: text(200),
  kind: Schema.Literals(kinds),
  required: Schema.optionalKey(Schema.Boolean),
  options: Schema.optionalKey(list(text(100), 0, 30)),
})
const FormField = Schema.Struct({ ...field(FIELD_KINDS), highlight: Schema.optionalKey(Schema.Boolean) })
const ObjectField = Schema.Struct({
  ...field([...FIELD_KINDS, 'reference'] as const),
  reference_target: Schema.optionalKey(Schema.Literals(['member', 'program', 'price', 'sale'])),
})

const Benefit = Schema.Struct({
  kind: Schema.Literals(['gym_access', 'program_access']),
  name: text(100),
  usage_limit: Schema.optionalKey(wholeNumber(1, 999_999)),
  program_kind: Schema.optionalKey(programKind),
})
const Variant = Schema.Struct({
  name: Schema.optionalKey(text(100)),
  amount: Schema.optionalKey(amount),
  duration_days: wholeNumber(1, 3660),
  benefits: list(Benefit, 1, 10),
})
const Schedule = Schema.Struct({
  start_date: Schema.optionalKey(Schema.String),
  time: Schema.String.check(Schema.isPattern(/^([01]\d|2[0-3]):[0-5]\d$/)),
  weeks: Schema.optionalKey(wholeNumber(1, 26)),
  weekdays: Schema.optionalKey(list(Schema.Literals(DAYS), 1, 7)),
})

const refuse = (what: string, problems: Problems) =>
  apiError(422, 'validation_failed', `The ${what} would not work like this.`, problems)
const opened = (page: OpenedPage) => Effect.succeed(page)

function checkFields(what: string, raw: unknown, references: boolean) {
  const read = readFields(raw, [], { references })
  if (!read.ok) return refuse(what, { fields: [read.error] })
  return Effect.succeed(read.value.map(({ id: _id, ...shown }) => shown))
}

const isDay = (day: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(day) && !Number.isNaN(Date.parse(day)) && new Date(day).toISOString().startsWith(day)

function planSchedule({ start_date, time, weeks = 1, weekdays }: typeof Schedule.Type, today: string, problems: Problems) {
  const start = start_date ?? today
  if (!isDay(start)) {
    add(problems, 'schedule.start_date', 'must be a date such as 2026-01-31')
    return null
  }
  if (start < today) add(problems, 'schedule.start_date', `is in the past. Today is ${today}`)
  const days = weekdays ? [...new Set(weekdays)].map((day) => DAYS.indexOf(day)) : [new Date(start).getUTCDay()]
  return { start_date: start, time, weeks, weekdays: days }
}

export const PAGE_TOOLS: readonly AppTool[] = [
  defineTool({
    name: 'open_page',
    description: 'Shows a built-in page of the portal to the person. A page of an app needs open_app_page. You do not see what is on it.',
    input: Schema.Struct({ page: Schema.Literals(LIST_PAGES) }),
    run: (caller, { page }) => Effect.andThen(requireNeeds(caller, PAGE_NEEDS[page]), opened({ page })),
  }),
  defineTool({
    name: 'draft_form',
    description:
      'Fills in the New form page: questions that a member or staff answers, such as a waiver or a health check. asked says when members fill it in online: never means only staff do. highlight shows an answer to coaches on the class list. A choice or choices question needs options.',
    input: Schema.Struct({
      name: text(100),
      body: Schema.optionalKey(text(20_000)),
      asked: Schema.Literals(['never', 'once', 'every_booking']),
      on_new_member: Schema.optionalKey(Schema.Boolean),
      fields: list(FormField, 1, 20),
    }),
    needs: { feature: 'forms' },
    run: (_caller, { fields, ...form }) =>
      Effect.flatMap(checkFields('form', fields, false), (checked) => opened({ page: 'new_form', form: { ...form, fields: checked } })),
  }),
  defineTool({
    name: 'draft_metaobject',
    description:
      'Fills in the New metaobject page: a plain list of records that staff keep, such as supplier contacts. It has no pages, rules, or actions of its own; draft an app for those. It needs a text field first, to name each entry. The person adds the entries after they save it. A reference field links to a member, program, price, or sale.',
    input: Schema.Struct({ name: text(100), fields: list(ObjectField, 1, 20) }),
    needs: { feature: 'objects' },
    run: (_caller, { name, fields }) =>
      fields.some(({ kind }) => kind === 'text')
        ? Effect.flatMap(checkFields('metaobject', fields, true), (checked) =>
            opened({ page: 'new_metaobject', metaobject: { name, fields: checked } }),
          )
        : refuse('metaobject', { fields: ['needs a text field to name each entry'] }),
  }),
  defineTool({
    name: 'draft_product',
    description:
      'Fills in the New product page. The benefit kind gym_access is general access, for any kind of business. A membership gives access for a length of time. A pass gives a number of bookings. amount is a price in the currency of the business, such as "120.50". Send it only when the person named it. Use one variant, or several with names, such as Monthly and Yearly. Each benefit is gym_access, or program_access for bookings. usage_limit is the number of uses; leave it out for unlimited. program_kind limits a program_access benefit to one kind of program.',
    input: Schema.Struct({
      name: text(100),
      kind: Schema.Literals(['membership', 'pass']),
      description: Schema.optionalKey(text(2000)),
      variants: list(Variant, 1, 10),
    }),
    needs: { permission: 'products:create' },
    run: (_caller, { name, kind, description = null, variants }) => {
      const names = variants.map((variant) => variant.name?.toLowerCase() ?? '')
      if (names.length > 1 && (names.includes('') || findRepeats(names).length > 0)) {
        return refuse('product', { variants: ['need different names'] })
      }
      return opened({
        page: 'new_product',
        product: {
          name,
          kind,
          description,
          variants: variants.map((variant) => ({
            name: variant.name ?? null,
            amount: variant.amount ?? null,
            duration_days: variant.duration_days,
            benefits: variant.benefits.map((benefit) => ({
              kind: benefit.kind,
              name: benefit.name,
              usage_limit: benefit.usage_limit ?? null,
              program_kind: benefit.kind === 'program_access' ? (benefit.program_kind ?? null) : null,
            })),
          })),
        },
      })
    },
  }),
  defineTool({
    name: 'draft_program',
    description:
      'Fills in the New program page: a group_class, an event, or an appointment that members book. schedule adds the first sessions. Leave it out when the person named no time. start_date is YYYY-MM-DD, and today when left out. weekdays are the days of each week, and the day of start_date when left out. weeks is how many weeks to repeat, and 1 when left out. tickets are what a visitor pays for one spot. amount is a price in the currency of the business, such as "25.50". Send it only when the person named it. The person chooses the location and the coaches.',
    input: Schema.Struct({
      name: text(100),
      kind: programKind,
      description: Schema.optionalKey(text(2000)),
      capacity: wholeNumber(1, 10_000),
      duration_minutes: wholeNumber(1, 1440),
      schedule: Schema.optionalKey(Schedule),
      tickets: Schema.optionalKey(list(Schema.Struct({ name: text(100), amount: Schema.optionalKey(amount) }), 0, 10)),
    }),
    needs: { permission: 'programs:manage' },
    run: (caller, { description = null, schedule, tickets = [], ...program }) => {
      const problems: Problems = {}
      const plan = schedule ? planSchedule(schedule, todayOf(caller), problems) : null
      if (findRepeats(tickets.map(({ name }) => name.toLowerCase())).length > 0) add(problems, 'tickets', 'need different names')
      if (Object.keys(problems).length > 0) return refuse('program', problems)
      return opened({
        page: 'new_program',
        program: {
          ...program,
          description,
          schedule: plan,
          tickets: tickets.map(({ name, amount: price = null }) => ({ name, amount: price })),
        },
      })
    },
  }),
]

export const PAGE_TOOL_NAMES: ReadonlySet<string> = new Set(PAGE_TOOLS.map(({ name }) => name))
