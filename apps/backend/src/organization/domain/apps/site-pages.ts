import type { Schemas } from '@flowfokus/api'
import { and, eq } from 'drizzle-orm'
import { Effect, Predicate } from 'effect'
import { apiError } from '../../../http/errors.ts'
import { Database, transact } from '../../db/client.ts'
import { type MetaobjectEntryRow, programs, type StoredField, type StoredManifest, type StoredValues } from '../../db/schema.ts'
import { addMemberEntry, askedFields, fitsFilter, listAvailable, loadLiveRows, type Moment, nameOf, pickFields, runMemberAction } from '../objects/index.ts'
import { loadDefinitions } from './check.ts'
import { isSiteField, toStoredFields } from './fields.ts'
import { liveOf, loadOpenApps } from './store.ts'
import { compileView } from './view-code.ts'
import { isViewAllowed, versionOf } from './views.ts'

interface PageName {
  app: string
  page: string
}

const notFound = () => apiError(404, 'not_found', 'The record was not found.')

const loadLiveApps = Effect.fnUntraced(function* (organizationId: string) {
  return (yield* loadOpenApps(organizationId)).flatMap((loaded) => {
    const manifest = liveOf(loaded)?.manifest
    return manifest ? [{ app: loaded.app, manifest }] : []
  })
})

export const listPublicPages = Effect.fn('Apps.listPublicPages')(function* (organizationId: string) {
  return (yield* loadLiveApps(organizationId))
    .flatMap(({ app, manifest }): Schemas['PublicPageLink'][] =>
      (manifest.site_pages ?? []).map(({ slug, title }) => ({ app: app.slug, page: slug, title })),
    )
    .sort((a, b) => a.title.localeCompare(b.title) || a.app.localeCompare(b.app) || a.page.localeCompare(b.page))
})

const loadSitePage = Effect.fnUntraced(function* (organizationId: string, name: PageName) {
  const live = (yield* loadLiveApps(organizationId)).find(({ app }) => app.slug === name.app)
  const page = live?.manifest.site_pages?.find(({ slug }) => slug === name.page)
  const object = live?.manifest.objects.find(({ type }) => type === page?.object_type)
  if (!live || !page || !object) return yield* notFound()
  const definition = (yield* loadDefinitions(organizationId)).find(({ appId, type }) => appId === live.app.id && type === object.type)
  if (!definition) return yield* notFound()
  const source = live.manifest.views?.find(({ id }) => id === page.view)?.source
  // WHY: Where custom screens are off, visitors get the plain table, and nothing says that something is missing.
  const view = source !== undefined && (yield* isViewAllowed(source)) ? { source } : null
  return { page, view, definition, fields: toStoredFields(object.fields), rows: yield* loadLiveRows(definition) }
})

export const loadPublishedPrograms = Effect.fnUntraced(function* (organizationId: string) {
  const database = yield* Database
  const rows = yield* database.query((db) =>
    db
      .select({ id: programs.id, name: programs.name })
      .from(programs)
      .where(and(eq(programs.organizationId, organizationId), eq(programs.published, true))),
  )
  return new Map(rows.map(({ id, name }) => [id, name]))
})

function sortByName(fields: readonly StoredField[], rows: readonly MetaobjectEntryRow[]): MetaobjectEntryRow[] {
  const nameOfRow = ({ values, handle, id }: MetaobjectEntryRow) => nameOf({ fields: [...fields] }, values, handle ?? id)
  return [...rows].sort((a, b) => nameOfRow(a).localeCompare(nameOfRow(b), undefined, { numeric: true }) || a.id.localeCompare(b.id))
}

const buildTable = Effect.fnUntraced(function* (
  organizationId: string,
  fields: readonly StoredField[],
  columnIds: readonly string[],
  rows: readonly MetaobjectEntryRow[],
) {
  const columns = columnIds.flatMap((id) => fields.filter((field) => field.id === id && isSiteField(field)))
  const linked = columns.some(({ reference_target }) => reference_target)
  const names = linked ? yield* loadPublishedPrograms(organizationId) : new Map<string, string>()
  const show = ({ id, reference_target }: StoredField, values: StoredValues) => {
    const value = values[id]
    if (!reference_target) return value
    return Predicate.isString(value) ? names.get(value) : undefined
  }
  const table: Schemas['PageTable'] = {
    columns: columns.map(({ id, label, kind }) => ({ id, label, kind })),
    rows: rows.map(({ values }) =>
      Object.fromEntries(
        columns.flatMap((column) => {
          const value = show(column, values)
          return value === undefined ? [] : [[column.id, value]]
        }),
      ),
    ),
  }
  return table
})

const fitsPage = ({ filter }: NonNullable<StoredManifest['site_pages']>[number]) => ({ values }: MetaobjectEntryRow) => fitsFilter(filter, values)

export const loadPublicPage = Effect.fn('Apps.loadPublicPage')(function* (organizationId: string, name: PageName) {
  const { page, view, fields, rows } = yield* loadSitePage(organizationId, name)
  const open = page.columns.length ? rows.filter(fitsPage(page)) : []
  const shown: Schemas['PublicPage'] = {
    title: page.title,
    table: yield* buildTable(organizationId, fields, page.columns, sortByName(fields, open)),
    has_own_entries: page.own_entries !== undefined,
    ...(view ? { view: { version: yield* Effect.promise(() => versionOf(view.source)) } } : {}),
  }
  return shown
})

export const loadPublicViewCode = Effect.fn('Apps.loadPublicViewCode')(function* (organizationId: string, name: PageName) {
  const { view } = yield* loadSitePage(organizationId, name)
  const compiled = view && compileView(view.source)
  return compiled?.ok ? { code: compiled.code } : yield* notFound()
})

export const loadMemberPage = Effect.fn('Apps.loadMemberPage')(function* (organizationId: string, memberId: string, name: PageName) {
  const { page, definition, fields, rows } = yield* loadSitePage(organizationId, name)
  if (!page.own_entries) return yield* notFound()
  const { member_field, columns, actions: ids = [], request } = page.own_entries
  const own = sortByName(fields, rows.filter(({ values }) => values[member_field] === memberId))
  const actions = definition.actions.filter(({ id }) => ids.includes(id))
  const shown: Schemas['MemberPage'] = {
    ...(yield* buildTable(organizationId, fields, columns, own)),
    actions: actions.map((action) => ({ id: action.id, label: action.label, asks: askedFields(definition.fields, action) })),
    request: request ? { label: request.label, asks: pickFields(definition.fields, request.asks) } : null,
    entries: own.map(({ id, values }) => ({ id, available_actions: listAvailable(actions, values) })),
  }
  return shown
})

export const runMemberPageAction = Effect.fn('Apps.runMemberPageAction')(function* (
  organizationId: string,
  memberId: string,
  { entryId, actionId, ...name }: PageName & { entryId: string; actionId: string },
  body: Record<string, unknown>,
  options: Moment,
) {
  const { page, definition } = yield* loadSitePage(organizationId, name)
  if (!page.own_entries?.actions?.includes(actionId)) return yield* notFound()
  const target = { id: definition.id, entryId, actionId, memberId, memberField: page.own_entries.member_field }
  yield* runMemberAction(organizationId, target, body, options)
  return yield* loadMemberPage(organizationId, memberId, name)
}, transact)

export const sendMemberRequest = Effect.fn('Apps.sendMemberRequest')(function* (
  organizationId: string,
  member: { id: string; userId: string },
  name: PageName,
  body: Record<string, unknown>,
  moment: Moment,
) {
  const { page, definition } = yield* loadSitePage(organizationId, name)
  if (!page.own_entries?.request) return yield* notFound()
  const { member_field: memberField, request } = page.own_entries
  yield* addMemberEntry(definition, { memberField, memberId: member.id, userId: member.userId }, { ...request, body }, moment)
  return yield* loadMemberPage(organizationId, member.id, name)
}, transact)
