import { RECORD_PAGE_NAMES, RECORD_PAGES, type RecordPageName, type Schemas } from '@flowfokus/api'
import { Schema } from 'effect'
import { findRecordKind } from '../records/fields.ts'
import { AppField, checkFields } from './app-field.ts'
import { add, findRepeats, key, list, type Problems, text } from './parts.ts'
import { AppReads, checkReads } from './reads.ts'

type Manifest = Schemas['AppManifest']

export const RECORD_NAMES = ['member', 'program', 'sale'] as const
const MAX_RECORD_FIELDS = 10
const recordFields = Schema.optionalKey(list(AppField, 0, MAX_RECORD_FIELDS))

export const RecordFields = Schema.Struct({ member: recordFields, program: recordFields, sale: recordFields })

export const Decisions = list(
  Schema.Struct({ id: key, label: text(60), asked: Schema.Literals(['booking', 'sale']), reads: AppReads }),
  0,
  10,
)

const PAGES = ['calendar', 'members', 'sales', 'programs', 'products', 'forms', 'metaobjects', 'apps', 'automations'] as const

const SidebarItem = Schema.Struct({
  page: Schema.optionalKey(Schema.Literals(PAGES)),
  app_page: Schema.optionalKey(key),
  label: Schema.optionalKey(text(40)),
})

export const Sidebar = Schema.Struct({
  groups: list(Schema.Struct({ label: Schema.optionalKey(text(40)), items: list(SidebarItem, 1, 15) }), 1, 6),
})

export const Look = Schema.Struct({
  accent: Schema.optionalKey(Schema.Literals(['ink', 'blue', 'green', 'orange', 'rose', 'violet'])),
  navigation: Schema.optionalKey(Schema.Literals(['side', 'top'])),
})

const pageSections = <const Id extends string>(sections: readonly { id: Id }[]) =>
  Schema.optionalKey(
    list(
      Schema.Struct({ section: Schema.Literals(sections.map(({ id }) => id)), hidden: Schema.optionalKey(Schema.Boolean) }),
      0,
      sections.length,
    ),
  )

export const RecordPages = Schema.Struct({
  member: pageSections(RECORD_PAGES.member),
  program: pageSections(RECORD_PAGES.program),
  sale: pageSections(RECORD_PAGES.sale),
})

const isKept = (page: RecordPageName, section: string) => RECORD_PAGES[page].some(({ id, kept }) => id === section && kept)

export function checkRecordPages({ sidebar, record_pages: pages }: Manifest, problems: Problems): void {
  if (!pages) return
  if (!sidebar) add(problems, 'record_pages', 'needs a sidebar in the same app')
  for (const page of RECORD_PAGE_NAMES) {
    const sections = pages[page] ?? []
    for (const index of findRepeats(sections.map(({ section }) => section))) add(problems, `record_pages.${page}.${index}`, 'is used twice')
    for (const [index, { section, hidden }] of sections.entries()) {
      if (hidden && isKept(page, section)) add(problems, `record_pages.${page}.${index}.hidden`, 'can move, but cannot be hidden')
    }
  }
}

export function checkRecordFields({ record_fields: added = {} }: Manifest, problems: Problems): void {
  for (const record of RECORD_NAMES) {
    const fields = added[record] ?? []
    const path = `record_fields.${record}`
    checkFields(fields, path, problems)
    const builtIn = new Set(findRecordKind(`$${record}s`)?.fields.map(({ id }) => id))
    for (const [index, { id }] of fields.entries()) {
      if (builtIn.has(id)) add(problems, `${path}.${index}.id`, `is a built-in field of every ${record}`)
    }
  }
}

export function checkDecisions({ objects, decisions = [] }: Manifest, problems: Problems): void {
  for (const index of findRepeats(decisions.map(({ id }) => id))) add(problems, `decisions.${index}.id`, 'is used twice')
  for (const [index, { reads }] of decisions.entries()) checkReads(objects, reads, `decisions.${index}.reads`, problems)
}

export function checkSidebar({ pages, sidebar, look }: Manifest, problems: Problems): void {
  if (look && !sidebar) add(problems, 'look', 'needs a sidebar in the same app')
  const items = (sidebar?.groups ?? []).flatMap(({ items: own }, g) => own.map((item, i) => ({ item, path: `sidebar.groups.${g}.items.${i}` })))
  for (const { item, path } of items) {
    if ((item.page === undefined) === (item.app_page === undefined)) add(problems, path, 'needs one of page and app_page')
    if (item.app_page !== undefined && !pages.some(({ slug }) => slug === item.app_page)) {
      add(problems, `${path}.app_page`, 'is not a page of this app')
    }
    if (item.app_page !== undefined && item.label !== undefined) add(problems, `${path}.label`, 'only fits a built-in page')
  }
  for (const index of findRepeats(items.map(({ item }) => `${item.page}/${item.app_page}`))) {
    add(problems, items[index]?.path ?? 'sidebar', 'is used twice')
  }
}
