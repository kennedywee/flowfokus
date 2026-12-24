import type { Schemas } from '@flowfokus/api'
import { Exit, Schema } from 'effect'
import type { StoredManifest } from '../../db/schema.ts'
import { findRecordKind } from '../records/fields.ts'
import { RECORD_NAMES } from './business.ts'
import { viewName } from './changes.ts'
import { needsCode, shapeProblems } from './manifest.ts'
import { listPanels, partSlug } from './panels.ts'
import { isReadyMade } from './views.ts'
import type { Problems } from './parts.ts'
import { listViewUses, readsOf } from './view-checks.ts'

export type Changes = Schemas['ShapeChanges']

type PanelName = NonNullable<NonNullable<Changes['remove']>['panels']>[number]

const MAX_NEW_ENTRIES = 50

export const USUAL: StoredManifest = {
  schema_version: 1,
  name: 'Business',
  icon: 'people',
  objects: [],
  pages: [],
  member_panels: [],
  sidebar: {
    groups: [
      { items: [{ page: 'calendar' }, { page: 'members' }, { page: 'sales' }] },
      { label: 'Catalog', items: [{ page: 'programs' }, { page: 'products' }] },
      { label: 'Customize', items: [{ page: 'forms' }, { page: 'metaobjects' }, { page: 'apps' }, { page: 'automations' }] },
    ],
  },
}

// WHY: The whole manifest is checked after the merge, so this only makes sure that the parts can be merged.
const Part = Schema.Record(Schema.String, Schema.Unknown)
const Parts = Schema.optionalKey(Schema.Array(Part))
const partWith = <Fields extends Schema.Struct.Fields>(fields: Fields) => Schema.StructWithRest(Schema.Struct(fields), [Part])
const Reads = Schema.Array(partWith({ object_type: Schema.String }))
const Page = partWith({ blocks: Schema.Array(partWith({ object_type: Schema.String, reads: Schema.optionalKey(Reads) })) })
const Sidebar = partWith({ groups: Schema.Array(partWith({ items: Schema.Array(Part) })) })
const Names = Schema.optionalKey(Schema.Array(Schema.String))
export const ChangesSchema = Schema.Struct({
  name: Schema.optionalKey(Schema.String),
  look: Schema.optionalKey(Part),
  objects: Parts,
  pages: Schema.optionalKey(Schema.Array(Page)),
  record_fields: Schema.optionalKey(Schema.Struct({ member: Parts, program: Parts, sale: Parts })),
  member_panels: Parts,
  program_panels: Parts,
  sale_panels: Parts,
  site_pages: Parts,
  decisions: Schema.optionalKey(Schema.Array(partWith({ reads: Reads }))),
  sidebar: Schema.optionalKey(Sidebar),
  record_pages: Schema.optionalKey(Part),
  code: Schema.optionalKey(Schema.String),
  views: Schema.optionalKey(Schema.Array(partWith({ id: Schema.String }))),
  entries: Schema.optionalKey(
    Schema.Array(Schema.Struct({ object_type: Schema.String, values: Part })).check(Schema.isMaxLength(MAX_NEW_ENTRIES)),
  ),
  remove: Schema.optionalKey(
    Schema.Struct({
      objects: Names,
      pages: Names,
      site_pages: Names,
      decisions: Names,
      panels: Schema.optionalKey(
        Schema.Array(Schema.Struct({ record: Schema.Literals(RECORD_NAMES), object_type: Schema.String, reference_field: Schema.String })),
      ),
      record_fields: Schema.optionalKey(Schema.Array(Schema.Struct({ record: Schema.Literals(RECORD_NAMES), id: Schema.String }))),
    }),
  ),
})
const decode = Schema.decodeUnknownExit(ChangesSchema, { errors: 'all', onExcessProperty: 'error' })

export function readChanges(raw: unknown): { ok: true; changes: Changes } | { ok: false; problems: Problems } {
  const read = decode(raw)
  if (Exit.isSuccess(read)) return { ok: true, changes: read.value as unknown as Changes }
  return { ok: false, problems: shapeProblems(read.cause, 'changes') }
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

function put<T>(before: readonly T[] = [], next: readonly T[] = [], keyOf: (item: T) => string): T[] {
  const given = new Map(next.map((item) => [keyOf(item), item]))
  const known = new Set(before.map(keyOf))
  // WHY: A whole list also says its order. A part of a list does not, so its items keep their places.
  if ([...known].every((key) => given.has(key))) return [...given.values()]
  return [...before.map((item) => given.get(keyOf(item)) ?? item), ...[...given].flatMap(([key, item]) => (known.has(key) ? [] : [item]))]
}

type ShownPages = NonNullable<StoredManifest['sidebar']>

function fitSidebar({ groups }: ShownPages, { gone, added }: { gone: ReadonlySet<string>; added: readonly string[] }): ShownPages {
  const kept = groups
    .map((group) => ({ ...group, items: group.items.filter(({ app_page: slug }) => slug === undefined || !gone.has(slug)) }))
    .filter(({ items }) => items.length > 0)
  const [first, ...others] = kept.length > 0 ? kept : USUAL.sidebar!.groups
  return { groups: [{ ...first!, items: [...first!.items, ...added.map((slug) => ({ app_page: slug }))] }, ...others] }
}

const listIfAny = <Key extends string, T>(key: Key, list: readonly T[]) => (list.length > 0 ? ({ [key]: list } as Record<Key, T[]>) : {})

export function mergeChanges(before: StoredManifest, changes: Changes): StoredManifest {
  const { remove = {} } = changes
  const noObjects = new Set(remove.objects)
  const noPages = new Set(remove.pages)
  const noDecisions = new Set(remove.decisions)
  const isLeft = ({ object_type: type }: { object_type: string }) => !noObjects.has(type)
  const panelKey = ({ object_type, reference_field }: Omit<PanelName, 'record'>) => `${object_type}/${reference_field}`
  const panels = (record: PanelName['record']) => {
    const gone = new Set(remove.panels?.flatMap((panel) => (panel.record === record ? [panelKey(panel)] : [])))
    return put(before[`${record}_panels`], changes[`${record}_panels`], panelKey).filter(
      (panel) => isLeft(panel) && (panel.reads ?? []).every(isLeft) && !gone.has(panelKey(panel)),
    )
  }

  const pages = put(before.pages, changes.pages, ({ slug }) => slug).flatMap((page) => {
    if (noPages.has(page.slug)) return []
    const blocks = page.blocks.filter((block) => isLeft(block) && readsOf(block).every(isLeft))
    return blocks.length > 0 || page.blocks.length === 0 ? [{ ...page, blocks }] : []
  })
  const slugs = new Set(pages.map(({ slug }) => slug))
  const old = new Set(before.pages.map(({ slug }) => slug))
  const named = new Set((changes.sidebar?.groups ?? []).flatMap(({ items }) => items.map(({ app_page: slug }) => slug)))
  const sidebar = fitSidebar(changes.sidebar ?? before.sidebar ?? USUAL.sidebar!, {
    gone: new Set([...old].filter((slug) => !slugs.has(slug))),
    added: [...slugs].filter((slug) => !old.has(slug) && !named.has(slug)),
  })

  const fields = RECORD_NAMES.flatMap((record) => {
    const gone = new Set(remove.record_fields?.flatMap((field) => (field.record === record ? [field.id] : [])))
    const isKept = ({ id }: Field) => !gone.has(id)
    const left = put(before.record_fields?.[record]?.filter(isKept), changes.record_fields?.[record]?.filter(isKept), ({ id }) => id)
    return left.length > 0 ? [[record, left] as const] : []
  })
  const noSitePages = new Set(remove.site_pages)
  const sitePages = put(before.site_pages, changes.site_pages, ({ slug }) => slug).filter((page) => isLeft(page) && !noSitePages.has(page.slug))
  const decisions = put(before.decisions, changes.decisions, ({ id }) => id)
    .filter(({ id }) => !noDecisions.has(id))
    .map((decision) => ({ ...decision, reads: decision.reads.filter(isLeft) }))
  const { record_fields: _fields, decisions: _decisions, program_panels: _program, sale_panels: _sale, site_pages: _site, views: _views, ...rest } = before
  const shown: StoredManifest = {
    ...rest,
    ...(changes.name === undefined ? {} : { name: changes.name }),
    ...(changes.look === undefined ? {} : { look: { ...before.look, ...changes.look } }),
    ...(changes.code === undefined ? {} : { code: changes.code }),
    ...(changes.record_pages === undefined ? {} : { record_pages: { ...before.record_pages, ...changes.record_pages } }),
    objects: put(before.objects, changes.objects, ({ type }) => type).filter(({ type }) => !noObjects.has(type)),
    pages,
    member_panels: panels('member'),
    ...listIfAny('program_panels', panels('program')),
    ...listIfAny('sale_panels', panels('sale')),
    ...listIfAny('site_pages', sitePages),
    ...(fields.length > 0 ? { record_fields: Object.fromEntries(fields) } : {}),
    ...listIfAny('decisions', decisions),
    sidebar,
  }
  const used = new Set(listViewUses(shown).map(({ view }) => view))
  // WHY: A new view that no page shows stays in, so the check can say so. An old one goes away with its page.
  const sent = new Set(changes.views?.map(({ id }) => id))
  const merged = { ...shown, ...listIfAny('views', put(before.views, changes.views, ({ id }) => id).filter(({ id }) => used.has(id) || sent.has(id))) }
  if (changes.code !== undefined || needsCode(merged)) return merged
  const { code: _unused, ...plain } = merged
  return plain
}

const listActions = ({ objects }: StoredManifest) =>
  objects.flatMap(({ type, actions = [] }) => actions.map((action) => ({ key: `${type}/${action.id}`, action })))

const listAutomations = ({ objects }: StoredManifest) =>
  objects.flatMap(({ type, name, automations = [] }) => automations.map((automation) => ({ key: `${type}/${automation.id}`, name, automation })))

function listNew<T extends { key: string }>(before: readonly T[], after: readonly T[]): T[] {
  return after.filter((item) => !before.some((old) => old.key === item.key && same(old, item)))
}

type Field = Schemas['AppField']
type Decision = Schemas['AppDecision']

function fieldsOf({ objects, record_fields: added = {} }: StoredManifest, type: string): readonly Field[] {
  const record = findRecordKind(type)?.record
  if (!record) return objects.find((object) => object.type === type)?.fields ?? []
  return record === 'session' || record === 'booking' ? [] : (added[record] ?? [])
}

const typesReadBy = ({ asked, reads }: Decision) =>
  new Set(['$members', ...(asked === 'booking' ? ['$programs'] : []), ...reads.map(({ object_type: type }) => type)])

// WHY: Code reads a value by the id of its field, so a new name or place changes nothing for a check.
function readsOtherData(before: StoredManifest, after: StoredManifest, decision: Decision): boolean {
  return [...typesReadBy(decision)].some((type) => {
    const old = fieldsOf(before, type)
    const next = fieldsOf(after, type)
    const lost = old.some(({ id, options }) => {
      const kept = next.find((field) => field.id === id)
      return !kept || options.some((option) => !kept.options.includes(option))
    })
    return lost || next.some(({ id }) => !old.some((field) => field.id === id) && after.code?.includes(id))
  })
}

// WHY: A custom view can offer each change its reader may make, so the assistant never puts one live by itself.
const listNewViews = (before: StoredManifest, after: StoredManifest) =>
  (after.views ?? [])
    .filter(({ id, source }) => !isReadyMade(source) && before.views?.find((view) => view.id === id)?.source !== source)
    .map((view) => viewName(after, view) ?? view.id)

export interface Risk {
  label: string
  value: string
}

// WHY: Undo gives back a name or a page, but not a booking that was refused or a sale that was made. A person agrees to these first.
export function listRisks(before: StoredManifest, after: StoredManifest): Risk[] {
  const newCode = !same(before.code, after.code)
  const decisionsOf = ({ decisions = [] }: StoredManifest) => decisions.map((decision) => ({ key: decision.id, decision }))
  const changed = new Set(listNew(decisionsOf(before), decisionsOf(after)).map(({ key }) => key))
  const decisions = decisionsOf(after).filter(({ key, decision }) => newCode || changed.has(key) || readsOtherData(before, after, decision))
  const ended = decisionsOf(before).filter(({ key }) => !after.decisions?.some(({ id }) => id === key))
  const actions = listNew(listActions(before), listActions(after))
  const sales = actions.filter(({ action }) => action.sale)
  const coded = (newCode ? listActions(after) : actions).filter(({ action }) => action.code)
  const automations = listNew(listAutomations(before), listAutomations(after))
  const lines = (label: string, names: readonly string[]) => (names.length > 0 ? [{ label, value: names.join('\n') }] : [])
  const newViews = new Set((after.views ?? []).filter((view) => !before.views?.some((old) => same(old, view))).map(({ id }) => id))
  const sitePages = (after.site_pages ?? []).filter((page) => !before.site_pages?.some((old) => same(old, page)) || (page.view && newViews.has(page.view)))
  return [
    ...lines('Everyone can see', sitePages.map(({ title }) => title)),
    ...lines('Can refuse a booking or a sale', decisions.map(({ decision }) => decision.label)),
    ...lines('No longer checked', ended.map(({ decision }) => decision.label)),
    ...lines('Records a sale', sales.map(({ action }) => action.label)),
    ...lines('Runs code', coded.map(({ action }) => action.label)),
    ...lines('Screens with new code', listNewViews(before, after)),
    ...lines('Runs by itself', automations.map(({ name }) => name)),
  ]
}

const PAGE_OF = { member: 'Member page', program: 'Program page', sale: 'Sale page' } as const

export function listChangedPages(before: StoredManifest, after: StoredManifest): Schemas['AssistantPreviewPage'][] {
  const changedViews = new Set((after.views ?? []).filter((view) => !before.views?.some((old) => same(old, view))).map(({ id }) => id))
  const changedTypes = new Set(after.objects.filter((object) => !before.objects.some((old) => same(old, object))).map(({ type }) => type))
  const changed = after.pages.filter((page) => {
    const old = before.pages.find(({ slug }) => slug === page.slug)
    return !same(old, page) || page.blocks.some((block) => block.kind === 'view' && changedViews.has(block.view))
  })
  const uses = after.pages.filter(
    (page) => !changed.includes(page) && page.blocks.some((block) => [block, ...readsOf(block)].some(({ object_type: type }) => changedTypes.has(type))),
  )
  const sections = listPanels(after)
    .filter(({ part, panel }) => !before[part]?.some((old) => same(old, panel)) || (panel.view !== undefined && changedViews.has(panel.view)))
    .map(({ target, part, index, panel }) => ({ slug: partSlug({ part, index }), title: `${PAGE_OF[target]} · ${panel.title}` }))
  const sitePages = (after.site_pages ?? []).flatMap((page, index) => {
    const isSame = before.site_pages?.some((old) => same(old, page)) && !(page.view && changedViews.has(page.view))
    return isSame ? [] : [{ slug: partSlug({ part: 'site_pages', index }), title: `Public page · ${page.title}` }]
  })
  const nameOf = ({ slug, title }: { slug: string; title: string }) => ({ slug, title })
  // WHY: The portal opens the first page by itself, so a page that changes comes before one that only shows a changed list.
  return [...changed.map(nameOf), ...sections, ...sitePages, ...uses.map(nameOf)]
}
