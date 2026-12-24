import { arrangeSections, RECORD_PAGE_NAMES, type RecordPageName, type Schemas } from '@flowfokus/api'
import type { StoredAction, StoredAutomation, StoredManifest, StoredRule } from '../../db/schema.ts'
import { RECORD_NAMES } from './business.ts'
import { listViewUses } from './view-checks.ts'
import { describeAutomation, describeRule } from '../objects/index.ts'

const RECORD_LABEL = { member: 'Member', program: 'Program', sale: 'Sale' } as const

type Change = Schemas['AppChange']
type Subject = Change['subject']
type Field = Schemas['AppField']

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

function compare<T>(
  subject: Subject,
  before: readonly T[],
  after: readonly T[],
  read: { key: (item: T) => string; name: (item: T) => string },
  extra: Partial<Pick<Change, 'parent'>> & { entries?: (item: T) => number } = {},
): Change[] {
  const row = (action: Change['action'], item: T): Change => ({
    action,
    subject,
    name: read.name(item),
    parent: extra.parent ?? null,
    entry_count: action === 'removed' && extra.entries ? extra.entries(item) : null,
  })
  const beforeByKey = new Map(before.map((item) => [read.key(item), item]))
  const afterKeys = new Set(after.map(read.key))
  return [
    ...after.flatMap((item) => {
      const old = beforeByKey.get(read.key(item))
      if (old === undefined) return [row('added', item)]
      return same(old, item) ? [] : [row('changed', item)]
    }),
    ...before.filter((item) => !afterKeys.has(read.key(item))).map((item) => row('removed', item)),
  ]
}

export const viewName = (manifest: StoredManifest, { id }: Schemas['AppView']) => listViewUses(manifest).find(({ view }) => view === id)?.title

// WHY: An automation acts without a person, so it has its own line also when its whole object is new.
function listAutomations(object: StoredManifest['objects'][number], old: StoredManifest['objects'][number] | undefined): Change[] {
  const both = {
    fields: [...object.fields, ...(old?.fields ?? [])],
    actions: [...(object.actions ?? []), ...(old?.actions ?? [])],
  }
  const read = { key: ({ id }: StoredAutomation) => id, name: (item: StoredAutomation) => describeAutomation(both, item) }
  return compare<StoredAutomation>('automation', old?.automations ?? [], object.automations ?? [], read, { parent: object.name })
}

export function listChanges(
  live: StoredManifest | undefined,
  draft: StoredManifest,
  entryCounts: ReadonlyMap<string, number>,
): Change[] {
  const before = live ?? { ...draft, objects: [], pages: [], member_panels: [], program_panels: [], sale_panels: [], site_pages: [], record_fields: {}, decisions: [], sidebar: undefined, look: undefined, record_pages: undefined, code: undefined, views: [] }
  const identity = ({ name, icon }: StoredManifest) => ({ name, icon })
  const app = same(identity(before), identity(draft))
    ? []
    : compare('app', [identity(before)], [identity(draft)], { key: () => 'app', name: ({ name }) => name })

  // WHY: Only the fields in both versions show whether someone moved a field. Added and removed fields have their own line.
  const summarize = ({ type, name, fields }: StoredManifest['objects'][number], other: StoredManifest) => {
    const others = new Set(other.objects.find((object) => object.type === type)?.fields.map(({ id }) => id))
    return { type, name, order: fields.map(({ id }) => id).filter((id) => others.has(id)) }
  }
  const objects = compare(
    'object',
    before.objects.map((object) => summarize(object, draft)),
    draft.objects.map((object) => summarize(object, before)),
    { key: ({ type }) => type, name: ({ name }) => name },
    { entries: ({ type }) => entryCounts.get(type) ?? 0 },
  )
  const parts = draft.objects.flatMap((object) => {
    const old = before.objects.find(({ type }) => type === object.type)
    if (!old) return listAutomations(object, undefined)
    const read = { key: ({ id }: Field) => id, name: ({ label }: Field) => label }
    const parent = { parent: object.name }
    const ruleName = (rule: StoredRule) => describeRule([...object.fields, ...old.fields], rule)
    const rule = { key: ruleName, name: ruleName }
    const action = { key: ({ id }: StoredAction) => id, name: ({ label }: StoredAction) => label }
    return [
      ...compare<Field>('field', old.fields, object.fields, read, parent),
      ...compare<StoredRule>('rule', old.rules ?? [], object.rules ?? [], rule, parent),
      ...compare<StoredAction>('action', old.actions ?? [], object.actions ?? [], action, parent),
      ...listAutomations(object, old),
    ]
  })
  const panel = {
    key: ({ object_type, reference_field, title }: Schemas['AppRecordPanel']) => `${object_type}/${reference_field}/${title}`,
    name: ({ title }: Schemas['AppRecordPanel']) => title,
  }
  const field = { key: ({ id }: Field) => id, name: ({ label }: Field) => label }
  const added = RECORD_NAMES.flatMap((record) =>
    compare<Field>('record_field', before.record_fields?.[record] ?? [], draft.record_fields?.[record] ?? [], field, { parent: RECORD_LABEL[record] }),
  )
  const sidebar = ({ sidebar: shown }: StoredManifest) => (shown === undefined ? [] : [shown])
  const looks = ({ look }: StoredManifest) => (look === undefined ? [] : [look])
  const layouts = ({ record_pages: pages }: StoredManifest) => RECORD_PAGE_NAMES.map((page) => ({ page, sections: arrangeSections(page, pages) }))
  const layout = { key: ({ page }: { page: RecordPageName }) => page, name: ({ page }: { page: RecordPageName }) => `${page} page` }
  const code = ({ code: source }: StoredManifest) => (source === undefined ? [] : [source])
  return [
    ...app,
    ...objects,
    ...parts,
    ...added,
    ...compare('decision', before.decisions ?? [], draft.decisions ?? [], { key: ({ id }) => id, name: ({ label }) => label }),
    ...compare('sidebar', sidebar(before), sidebar(draft), { key: () => 'sidebar', name: () => 'sidebar' }),
    ...compare('look', looks(before), looks(draft), { key: () => 'look', name: () => 'look' }),
    ...compare('record_page', layouts(before), layouts(draft), layout),
    ...compare('code', code(before), code(draft), { key: () => 'code', name: () => 'code' }),
    ...compare('view', before.views ?? [], draft.views ?? [], { key: ({ id }) => id, name: (view) => viewName(draft, view) ?? viewName(before, view) ?? view.id }),
    ...compare('page', before.pages, draft.pages, { key: ({ slug }) => slug, name: ({ title }) => title }),
    ...compare('member_panel', before.member_panels, draft.member_panels, panel),
    ...compare('program_panel', before.program_panels ?? [], draft.program_panels ?? [], panel),
    ...compare('sale_panel', before.sale_panels ?? [], draft.sale_panels ?? [], panel),
    ...compare('site_page', before.site_pages ?? [], draft.site_pages ?? [], { key: ({ slug }) => slug, name: ({ title }) => title }),
  ]
}
