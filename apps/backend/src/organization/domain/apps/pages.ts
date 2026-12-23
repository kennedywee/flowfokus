import type { Permission, Schemas } from '@flowfokus/api'
import { and, eq } from 'drizzle-orm'
import { Effect } from 'effect'
import { apiError } from '../../../http/errors.ts'
import { Database } from '../../db/client.ts'
import { members, type StoredManifest } from '../../db/schema.ts'
import { fitsFilter, loadLiveRows, requireCodeFeature, serializeEntries } from '../objects/index.ts'
import { loadDefinitions } from './check.ts'
import { toStoredFields } from './fields.ts'
import { drawScreen, listEntries } from './screens.ts'
import { draftOf, liveOf, loadOpenApps, type LoadedApp } from './store.ts'

interface Reader {
  organizationId: string
  permissions: readonly Permission[]
}

interface PageReader extends Reader {
  today: string
}

type TableData = Omit<Schemas['AppTable'], 'title' | 'columns'>

const notFound = () => apiError(404, 'not_found', 'The record was not found.')

const isLive = (loaded: LoadedApp) => liveOf(loaded) !== undefined

const loadTables = Effect.fnUntraced(function* (
  { organizationId, permissions }: Reader,
  appId: string,
  manifest: StoredManifest,
  types: ReadonlySet<string>,
) {
  const owned = (yield* loadDefinitions(organizationId)).filter((definition) => definition.appId === appId)
  const tables = new Map<string, TableData>()
  for (const object of manifest.objects) {
    if (!types.has(object.type)) continue
    const definition = owned.find(({ type }) => type === object.type)
    const fields = toStoredFields(object.fields)
    const actions = object.actions ?? []
    const rows = definition && permissions.includes('members:read') ? yield* loadLiveRows(definition) : []
    const entries = yield* serializeEntries({ organizationId, fields, actions }, rows, permissions)
    tables.set(object.type, { object_id: definition?.id ?? null, object_name: object.name, fields, actions, entries })
  }
  return tables
})

const showScreen = Effect.fnUntraced(function* (
  reader: PageReader,
  manifest: StoredManifest,
  { draw }: Extract<Schemas['AppBlock'], { kind: 'screen' }>,
  table: Schemas['AppTable'],
) {
  // WHY: Staff keep working with the entries when the code of a screen breaks or is turned off.
  const drawn = yield* requireCodeFeature(reader.organizationId).pipe(
    Effect.andThen(drawScreen({ ...reader, scope: reader.organizationId }, { source: manifest.code ?? '', draw }, table.entries)),
    Effect.catchTag('ApiError', ({ message }) => Effect.succeed({ ok: false as const, reason: message })),
  )
  if (drawn.ok) return { table, nodes: drawn.nodes, problem: null }
  const problem = reader.permissions.includes('settings:manage') ? drawn.reason : 'Ask someone who manages apps to look at it.'
  return { table, nodes: listEntries(table.entries), problem }
})

const buildBlock = Effect.fnUntraced(function* (
  reader: PageReader,
  manifest: StoredManifest,
  block: Schemas['AppBlock'],
  tables: ReadonlyMap<string, TableData>,
) {
  const table = tables.get(block.object_type)
  if (!table) throw new Error('A block shows an object that the app does not have.')
  const entries = table.entries.filter(({ values }) => fitsFilter(block.filter, values))
  const view: Schemas['AppPageBlock'] = { metric: null, table: null, screen: null }
  if (block.kind === 'metric') return { ...view, metric: { title: block.title, value: entries.length } }
  const shown = { ...table, title: block.title, columns: block.kind === 'table' ? block.columns : [], entries }
  if (block.kind === 'table') return { ...view, table: shown }
  return { ...view, screen: yield* showScreen(reader, manifest, block, shown) }
})

export const loadAppPage = Effect.fn('Apps.loadAppPage')(function* (
  reader: PageReader,
  names: { app: string; page: string },
  options: { draft: boolean },
) {
  const needed = options.draft ? 'settings:manage' : 'members:read'
  if (!reader.permissions.includes(needed)) {
    return yield* apiError(403, 'forbidden', `This action needs the ${needed} permission.`)
  }
  const loaded = (yield* loadOpenApps(reader.organizationId)).find(({ app }) => app.slug === names.app)
  if (!loaded || loaded.app.archivedAt) return yield* notFound()
  const manifest = (options.draft ? draftOf(loaded) : liveOf(loaded))?.manifest
  const page = manifest?.pages.find(({ slug }) => slug === names.page)
  if (!manifest || !page) return yield* notFound()
  const types = new Set(page.blocks.map(({ object_type }) => object_type))
  const tables = yield* loadTables(reader, loaded.app.id, manifest, types)
  const view: Schemas['AppPageView'] = {
    app_id: loaded.app.id,
    app_name: manifest.name,
    app_revision: loaded.app.revision,
    draft: options.draft,
    title: page.title,
    blocks: yield* Effect.forEach(page.blocks, (block) => buildBlock(reader, manifest, block, tables), { concurrency: 'unbounded' }),
  }
  return view
})

export const loadAppPanels = Effect.fn('Apps.loadAppPanels')(function* (reader: Reader, memberId: string) {
  const database = yield* Database
  const [member] = yield* database.query((db) =>
    db
      .select({ id: members.id })
      .from(members)
      .where(and(eq(members.organizationId, reader.organizationId), eq(members.id, memberId)))
      .limit(1),
  )
  if (!member) return yield* notFound()

  const panels: Schemas['AppPanel'][] = []
  for (const loaded of (yield* loadOpenApps(reader.organizationId)).filter(isLive)) {
    const manifest = liveOf(loaded)?.manifest
    if (!manifest || manifest.member_panels.length === 0) continue
    const types = new Set(manifest.member_panels.map(({ object_type }) => object_type))
    const tables = yield* loadTables(reader, loaded.app.id, manifest, types)
    for (const { title, object_type, reference_field, columns } of manifest.member_panels) {
      const table = tables.get(object_type)
      if (!table) continue
      const entries = table.entries.filter(({ values }) => values[reference_field] === member.id)
      panels.push({ app_name: manifest.name, reference_field, table: { ...table, title, columns, entries } })
    }
  }
  return panels
})

export const loadAppNav = Effect.fn('Apps.loadAppNav')(function* (organizationId: string) {
  const nav = (yield* loadOpenApps(organizationId)).filter(isLive).flatMap((loaded): Schemas['AppNav'][] => {
    const manifest = liveOf(loaded)?.manifest
    if (!manifest) return []
    const pages = manifest.pages.map(({ slug, title }) => ({ slug, title }))
    return [{ slug: loaded.app.slug, name: manifest.name, icon: manifest.icon, pages }]
  })
  return nav.sort((a, b) => a.name.localeCompare(b.name) || a.slug.localeCompare(b.slug))
})
