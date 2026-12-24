import type { Permission, Schemas } from '@flowfokus/api'
import { Effect } from 'effect'
import { apiError } from '../../../http/errors.ts'
import type { MetaobjectEntryRow, StoredManifest, StoredValues } from '../../db/schema.ts'
import { loadLiveApps } from '../live-apps.ts'
import { findRecordKind, mayRead, type RecordKind } from '../records/fields.ts'
import { loadRecords } from '../records/load.ts'
import type { RecordFilter, RecordReader } from '../records/reader.ts'
import { fitsFilter, loadLiveRows, serializeEntries } from '../objects/index.ts'
import { loadDefinitions } from './check.ts'
import { toStoredFields } from './fields.ts'
import { drawScreen, listEntries } from './screens.ts'
import { findPanel } from './panels.ts'
import { compileView } from './view-code.ts'
import { readsOf } from './view-checks.ts'
import { isViewAllowed, versionOf, VIEWS_OFF } from './views.ts'
import { draftOf, liveOf, loadOpenApps, type LoadedApp } from './store.ts'

interface Reader {
  organizationId: string
  permissions: readonly Permission[]
}

export interface PageReader extends Reader, RecordReader {
  today: string
}

const MAX_SHOWN = 500

type TableData = Omit<Schemas['AppTable'], 'title' | 'columns'>

const notFound = () => apiError(404, 'not_found', 'The record was not found.')

const isLive = (loaded: LoadedApp) => liveOf(loaded) !== undefined

const PREVIEWED_AT = '2026-01-01T00:00:00.000Z'

const newRow = ({ organizationId }: Reader, object: StoredManifest['objects'][number], values: StoredValues): MetaobjectEntryRow => ({
  id: crypto.randomUUID(),
  organizationId,
  definitionId: crypto.randomUUID(),
  handle: null,
  name: object.name,
  body: null,
  fields: toStoredFields(object.fields),
  values,
  recordedByUserId: null,
  archivedAt: null,
  createdAt: PREVIEWED_AT,
  updatedAt: PREVIEWED_AT,
})

export type NewEntries = readonly { object_type: string; values: Record<string, unknown> }[]

export const loadTables = Effect.fnUntraced(function* (
  reader: Reader,
  appId: string | null,
  manifest: StoredManifest,
  types: ReadonlySet<string>,
  added: NewEntries = [],
) {
  const { organizationId, permissions } = reader
  const owned = (yield* loadDefinitions(organizationId)).filter((definition) => definition.appId === appId)
  const tables = new Map<string, TableData>()
  for (const object of manifest.objects) {
    if (!types.has(object.type)) continue
    const definition = owned.find(({ type }) => type === object.type)
    const fields = toStoredFields(object.fields)
    const actions = object.actions ?? []
    const saved = definition && permissions.includes('members:read') ? yield* loadLiveRows(definition) : []
    const rows = [...saved, ...added.flatMap(({ object_type: type, values }) => (type === object.type ? [newRow(reader, object, values as StoredValues)] : []))]
    const entries = yield* serializeEntries({ organizationId, fields, actions }, rows, permissions)
    tables.set(object.type, { object_id: definition?.id ?? null, object_name: object.name, fields, actions, entries })
  }
  return tables
})

export const loadBuiltIn = Effect.fnUntraced(function* (
  reader: PageReader,
  manifest: StoredManifest,
  types: Iterable<string>,
  filterOf: (kind: RecordKind) => RecordFilter = () => ({}),
) {
  const tables = new Map<string, TableData>()
  for (const type of types) {
    const kind = findRecordKind(type)
    if (!kind || !mayRead(kind, reader.permissions)) continue
    const { fields, entries } = yield* loadRecords(reader, kind, filterOf(kind))
    const known = new Set(fields.map(({ id }) => id))
    // WHY: A draft can show a field that it adds itself, before the field exists.
    const own = kind.record === 'session' || kind.record === 'booking' ? [] : (manifest.record_fields?.[kind.record] ?? [])
    const drafted = toStoredFields(own.filter(({ id }) => !known.has(id)))
    tables.set(type, { object_id: null, object_name: kind.name, fields: [...fields, ...drafted], actions: [], entries, record: kind.record })
  }
  return tables
})

export const cut = <T extends { entries: Schemas['ObjectEntry'][] }>(table: T) => {
  const left = table.entries.length - MAX_SHOWN
  return left > 0 ? { ...table, entries: table.entries.slice(0, MAX_SHOWN), left_out: left } : table
}

type Entry = Schemas['ObjectEntry']

// WHY: A screen looks up what its entries point at, such as the member of a booking. Those must not fall out of the limit.
function pickRecords(shown: readonly Entry[], reads: readonly (readonly Entry[])[]): Entry[][] {
  const linked = new Set([shown, ...reads.map((entries) => entries.slice(0, MAX_SHOWN))].flat().flatMap(({ values }) => Object.values(values)))
  return reads.map((entries) => {
    if (entries.length <= MAX_SHOWN) return [...entries]
    const first = entries.filter(({ id }) => linked.has(id))
    const others = entries.filter(({ id }) => !linked.has(id))
    const kept = new Set([...first, ...others].slice(0, MAX_SHOWN).map(({ id }) => id))
    return entries.filter(({ id }) => kept.has(id))
  })
}

const showScreen = Effect.fnUntraced(function* (
  reader: PageReader,
  manifest: StoredManifest,
  { draw, reads = [] }: Extract<Schemas['AppBlock'], { kind: 'screen' }>,
  table: Schemas['AppTable'],
  tables: ReadonlyMap<string, TableData>,
) {
  const picked = pickRecords(table.entries, reads.map(({ object_type: type }) => tables.get(type)?.entries ?? []))
  const more = Object.fromEntries(reads.map(({ as }, index) => [as, picked[index] ?? []]))
  // WHY: Staff keep working with the entries when the code of a screen breaks or cannot run.
  const drawn = yield* drawScreen({ ...reader, scope: reader.organizationId }, { source: manifest.code ?? '', draw }, table.entries, more).pipe(
    Effect.catchTag('ApiError', ({ message }) => Effect.succeed({ ok: false as const, reason: message })),
  )
  if (drawn.ok) return { table, nodes: drawn.nodes, problem: null }
  const problem = reader.permissions.includes('settings:manage') ? drawn.reason : 'Ask someone who manages apps to look at it.'
  return { table, nodes: listEntries(table.entries), problem }
})

const MAX_FALLBACK_COLUMNS = 4

export const showView = Effect.fnUntraced(function* (
  reader: PageReader,
  { views = [] }: StoredManifest,
  { view, title, reads = [] }: { view: string; title: string; reads?: readonly Schemas['AppRead'][] },
  table: Schemas['AppTable'],
  tables: ReadonlyMap<string, TableData>,
) {
  const found = reads.flatMap(({ as, object_type: type }) => {
    const data = tables.get(type)
    return data ? [{ as, data }] : []
  })
  const picked = pickRecords(table.entries, found.map(({ data }) => data.entries))
  const source = views.find(({ id }) => id === view)?.source ?? ''
  const columns = table.fields.filter(({ kind }) => kind !== 'long_text').slice(0, MAX_FALLBACK_COLUMNS).map(({ id }) => id)
  const shown: Schemas['AppShownView'] = {
    view,
    title,
    version: yield* Effect.promise(() => versionOf(source)),
    today: reader.today,
    sources: [
      { as: 'entries', table: { ...table, columns } },
      ...found.map(({ as, data }, index) => ({ as, table: { ...data, title: data.object_name, columns: [], entries: picked[index] ?? [] } })),
    ],
    problem: (yield* isViewAllowed(source)) ? null : VIEWS_OFF,
  }
  return shown
})

const typesOf = (block: Schemas['AppBlock']) => [
  block.object_type,
  ...readsOf(block).map(({ object_type: type }) => type),
]

const buildBlock = Effect.fnUntraced(function* (
  reader: PageReader,
  manifest: StoredManifest,
  block: Schemas['AppBlock'],
  tables: ReadonlyMap<string, TableData>,
) {
  const view: Schemas['AppPageBlock'] = { metric: null, table: null, screen: null }
  const table = tables.get(block.object_type)
  // WHY: A count or a screen with missing records would say something wrong, so nothing shows instead.
  if (!table || typesOf(block).some((type) => !tables.has(type))) return view
  const entries = table.entries.filter(({ values }) => fitsFilter(block.filter, values))
  if (block.kind === 'metric') return { ...view, metric: { title: block.title, value: entries.length } }
  const shown = cut({ ...table, title: block.title, columns: block.kind === 'table' ? block.columns : [], entries })
  if (block.kind === 'table') return { ...view, table: shown }
  if (block.kind === 'view') return { ...view, view: yield* showView(reader, manifest, block, shown, tables) }
  return { ...view, screen: yield* showScreen(reader, manifest, block, shown, tables) }
})

interface SectionUse {
  target: Schemas['ScreenName']
  panel: Schemas['AppRecordPanel']
}
interface SectionApp {
  appId: string | null
  manifest: StoredManifest
  added?: NewEntries
}

const RECORD_KIND = { member: findRecordKind('$members'), program: findRecordKind('$programs'), sale: findRecordKind('$sales') }

export const showSections = Effect.fn('Apps.showSections')(function* (
  reader: PageReader,
  { appId, manifest, added }: SectionApp,
  sections: readonly SectionUse[],
  { screen, id }: { screen: Schemas['ScreenName']; id: string },
) {
  const types = new Set(sections.flatMap(({ panel }) => [panel.object_type, ...(panel.reads ?? []).map(({ object_type: type }) => type)]))
  // WHY: On the page of a member, a list of bookings or sales is about that member, so it can also hold the past ones.
  const own = screen === 'member' ? { memberId: id, past: true } : {}
  const builtIn = yield* loadBuiltIn(reader, manifest, types, ({ record }) => (record === 'booking' || record === 'sale' ? own : {}))
  const tables = new Map([...(yield* loadTables(reader, appId, manifest, types, added)), ...builtIn])
  const kind = RECORD_KIND[screen]
  const [entry] = kind && sections.some(({ panel }) => panel.view) ? (yield* loadRecords(reader, kind, { ids: [id] })).entries : []
  return yield* Effect.forEach(sections, ({ panel }) =>
    Effect.gen(function* () {
      const { title, object_type, reference_field, columns, view, reads = [] } = panel
      const table = tables.get(object_type)
      if (!table || reads.some(({ object_type: type }) => !tables.has(type))) return null
      const shown = cut({ ...table, title, columns, entries: table.entries.filter(({ values }) => values[reference_field] === id) })
      if (!view || !entry) return { table: shown }
      return { table: shown, view: { ...(yield* showView(reader, manifest, { view, title, reads }, shown, tables)), record: { reference_field, entry } } }
    }),
  )
})

const requireShownApp = Effect.fnUntraced(function* (reader: Reader, slug: string, options: { draft: boolean }) {
  const needed = options.draft ? 'settings:manage' : 'members:read'
  if (!reader.permissions.includes(needed)) {
    return yield* apiError(403, 'forbidden', `This action needs the ${needed} permission.`)
  }
  const loaded = (yield* loadOpenApps(reader.organizationId)).find(({ app }) => app.slug === slug)
  if (!loaded || loaded.app.archivedAt) return yield* notFound()
  const manifest = (options.draft ? draftOf(loaded) : liveOf(loaded))?.manifest
  return manifest ? { loaded, manifest } : yield* notFound()
})

export const loadViewCode = Effect.fn('Apps.loadViewCode')(function* (reader: Reader, names: { app: string; view: string }, options: { draft: boolean }) {
  const { manifest } = yield* requireShownApp(reader, names.app, options)
  const view = manifest.views?.find(({ id }) => id === names.view)
  if (!view || !(yield* isViewAllowed(view.source))) return yield* notFound()
  const compiled = compileView(view.source)
  return compiled.ok ? { code: compiled.code } : yield* notFound()
})

export const loadAppPage = Effect.fn('Apps.loadAppPage')(function* (reader: PageReader, names: { app: string; page: string }, options: { draft: boolean }) {
  const { loaded, manifest } = yield* requireShownApp(reader, names.app, options)
  return yield* showPage(reader, { id: loaded.app.id, revision: loaded.app.revision, draft: options.draft, manifest }, names.page)
})

interface Shown {
  id: string | null
  revision: number
  draft: boolean
  manifest: StoredManifest
  added?: NewEntries
}

const NOT_SAVED_ID = '00000000-0000-4000-8000-000000000000'

const showPage = Effect.fnUntraced(function* (reader: PageReader, { id, revision, draft, manifest, added }: Shown, slug: string) {
  const page = manifest.pages.find((candidate) => candidate.slug === slug)
  if (!page) return yield* notFound()
  const types = new Set(page.blocks.flatMap(typesOf))
  const own = yield* loadTables(reader, id, manifest, types, added)
  const tables = new Map([...own, ...(yield* loadBuiltIn(reader, manifest, types))])
  const view: Schemas['AppPageView'] = {
    app_id: id ?? NOT_SAVED_ID,
    app_name: manifest.name,
    app_revision: revision,
    draft,
    title: page.title,
    blocks: yield* Effect.forEach(page.blocks, (block) => buildBlock(reader, manifest, block, tables), { concurrency: 'unbounded' }),
  }
  return view
})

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

export const previewPage = Effect.fn('Apps.previewPage')(function* (reader: PageReader, shown: Omit<Shown, 'draft'>, slug: string) {
  const section = findPanel(shown.manifest, slug)
  const { page, record } = section
    ? yield* previewSection(reader, shown, section)
    : { page: yield* showPage(reader, { ...shown, draft: true }, slug), record: null }
  const views = new Set(page.blocks.flatMap(({ view }) => (view ? [view.view] : [])))
  const codes = (shown.manifest.views ?? []).flatMap(({ id, source }) => {
    const compiled = views.has(id) ? compileView(source) : null
    return compiled?.ok ? [{ view: id, code: compiled.code }] : []
  })
  return { page, views: codes, ...(record ? { record } : {}) }
})

export const loadLayout = Effect.fn('Apps.loadLayout')(function* (organizationId: string) {
  const app = (yield* loadLiveApps(organizationId)).find(({ manifest }) => manifest.sidebar)
  if (!app?.manifest.sidebar) return {}
  const { sidebar, record_pages: pages, look } = app.manifest
  return { sidebar: { app: app.slug, groups: sidebar.groups }, ...(pages ? { record_pages: pages } : {}), ...(look ? { look } : {}) }
})

const canShow = (permissions: readonly Permission[]) => (type: string) => {
  const kind = findRecordKind(type)
  return !kind || mayRead(kind, permissions)
}

export const loadAppNav = Effect.fn('Apps.loadAppNav')(function* (organizationId: string, permissions: readonly Permission[]) {
  const nav = (yield* loadOpenApps(organizationId)).filter(isLive).flatMap((loaded): Schemas['AppNav'][] => {
    const manifest = liveOf(loaded)?.manifest
    if (!manifest) return []
    const readable = manifest.pages.filter(({ blocks }) => blocks.some((block) => typesOf(block).every(canShow(permissions))))
    const pages = readable.map(({ slug, title }) => ({ slug, title }))
    return [{ slug: loaded.app.slug, name: manifest.name, icon: manifest.icon, pages }]
  })
  return nav.sort((a, b) => a.name.localeCompare(b.name) || a.slug.localeCompare(b.slug))
})
