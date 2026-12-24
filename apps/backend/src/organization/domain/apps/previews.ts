import type { Schemas } from '@flowfokus/api'
import { Effect } from 'effect'
import { fitsFilter } from '../objects/index.ts'
import { cut, loadBuiltIn, loadTables, NOT_SAVED_ID, notFound, type PageReader, type SectionUse, showPage, showSections, showView, type Shown } from './pages.ts'
import { findPanel, findSitePage } from './panels.ts'
import { loadPublishedPrograms } from './site-pages.ts'
import { compileView } from './view-code.ts'

type Values = Schemas['ObjectEntry']['values']

const RECORD_TYPE = { member: '$members', program: '$programs', sale: '$sales' } as const

// WHY: A section needs a record to show. One with entries says more than an empty one, so it goes first.
const previewSection = Effect.fnUntraced(function* (reader: PageReader, { id, revision, manifest, added }: Omit<Shown, 'draft'>, { target, panel }: SectionUse) {
  const candidates = yield* loadBuiltIn(reader, manifest, [RECORD_TYPE[target], panel.object_type])
  const own = yield* loadTables(reader, id, manifest, new Set([panel.object_type]), added)
  const linked = new Set((own.get(panel.object_type) ?? candidates.get(panel.object_type))?.entries.map(({ values }) => values[panel.reference_field]))
  const records = candidates.get(RECORD_TYPE[target])?.entries ?? []
  const record = records.find((entry) => linked.has(entry.id)) ?? records[0]
  if (!record) return yield* notFound()
  const [section] = yield* showSections(reader, { appId: id, manifest, added }, [{ target, panel }], { screen: target, id: record.id })
  if (!section) return yield* notFound()
  const { table, view } = section
  const page: Schemas['AppPageView'] = {
    app_id: id ?? NOT_SAVED_ID,
    app_name: manifest.name,
    app_revision: revision,
    draft: true,
    title: record.display_name,
    blocks: [{ metric: null, table: view ? null : table, screen: null, ...(view ? { view } : {}) }],
  }
  return { page, record: { screen: target, id: record.id } }
})

// WHY: Visitors see only the columns of a public page, so its preview must not show more than those.
const previewSitePage = Effect.fnUntraced(function* (reader: PageReader, { id, revision, manifest, added }: Omit<Shown, 'draft'>, page: Schemas['AppSitePage']) {
  const table = (yield* loadTables(reader, id, manifest, new Set([page.object_type]), added)).get(page.object_type)
  if (!table) return yield* notFound()
  const only = <T>(values: Record<string, T>) => Object.fromEntries(Object.entries(values).filter(([field]) => page.columns.includes(field)))
  const programs = yield* loadPublishedPrograms(reader.organizationId)
  const linked = new Set(table.fields.filter(({ reference_target: target }) => target).map(({ id: field }) => field))
  const naming = page.columns.find((column) => table.fields.some(({ id: field, kind }) => field === column && kind === 'text'))
  const show = (values: Values): Values =>
    Object.fromEntries(
      Object.entries(only(values)).flatMap(([field, value]) => {
        const shown = linked.has(field) ? programs.get(String(value)) : value
        return shown === undefined ? [] : [[field, shown]]
      }),
    )
  const entries = (page.columns.length > 0 ? table.entries : [])
    .filter(({ values }) => fitsFilter(page.filter, values))
    .sort((a, b) => a.display_name.localeCompare(b.display_name, undefined, { numeric: true }))
    .map((entry) => {
      const values = show(entry.values)
      const references = Object.fromEntries(Object.entries(entry.references).filter(([field]) => field in values))
      return { ...entry, display_name: String((naming && values[naming]) ?? ''), values, references, available_actions: [] }
    })
  const fields = table.fields.filter(({ id: field }) => page.columns.includes(field))
  const shown = cut({ ...table, title: page.title, columns: page.columns, fields, actions: [], entries })
  const view = page.view ? { ...(yield* showView(reader, manifest, { view: page.view, title: page.title }, shown, new Map())), public: true } : undefined
  const result: Schemas['AppPageView'] = {
    app_id: id ?? NOT_SAVED_ID,
    app_name: manifest.name,
    app_revision: revision,
    draft: true,
    title: page.title,
    blocks: [{ metric: null, table: view ? null : shown, screen: null, ...(view ? { view } : {}) }],
  }
  return result
})

const previewPart = Effect.fnUntraced(function* (reader: PageReader, shown: Omit<Shown, 'draft'>, slug: string) {
  const section = findPanel(shown.manifest, slug)
  if (section) return yield* previewSection(reader, shown, section)
  const sitePage = findSitePage(shown.manifest, slug)
  return { page: yield* sitePage ? previewSitePage(reader, shown, sitePage) : showPage(reader, { ...shown, draft: true }, slug), record: null }
})

export const previewPage = Effect.fn('Apps.previewPage')(function* (reader: PageReader, shown: Omit<Shown, 'draft'>, slug: string) {
  const { page, record } = yield* previewPart(reader, shown, slug)
  const views = new Set(page.blocks.flatMap(({ view }) => (view ? [view.view] : [])))
  const codes = (shown.manifest.views ?? []).flatMap(({ id, source }) => {
    const compiled = views.has(id) ? compileView(source) : null
    return compiled?.ok ? [{ view: id, code: compiled.code }] : []
  })
  return { page, views: codes, ...(record ? { record } : {}) }
})
