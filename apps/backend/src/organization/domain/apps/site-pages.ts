import type { Schemas } from '@flowfokus/api'
import { and, eq } from 'drizzle-orm'
import { Effect, Predicate } from 'effect'
import { isFeatureInEffect } from '../../../directory/features.ts'
import { apiError } from '../../../http/errors.ts'
import { Database } from '../../db/client.ts'
import { type ObjectRecordRow, programs, type StoredField, type StoredManifest, type StoredValues } from '../../db/schema.ts'
import { fitsFilter, loadLiveRows, nameOf } from '../objects/index.ts'
import { loadDefinitions } from './check.ts'
import { isSiteField, toStoredFields } from './fields.ts'
import { liveOf, loadOpenApps } from './store.ts'

interface PageName {
  app: string
  page: string
}

const notFound = () => apiError(404, 'not_found', 'The record was not found.')

const loadLiveApps = Effect.fnUntraced(function* (organizationId: string) {
  if (!(yield* isFeatureInEffect(organizationId, 'apps'))) return []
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
  return { page, fields: toStoredFields(object.fields), rows: yield* loadLiveRows(definition) }
})

const loadPublishedPrograms = Effect.fnUntraced(function* (organizationId: string) {
  const database = yield* Database
  const rows = yield* database.query((db) =>
    db
      .select({ id: programs.id, name: programs.name })
      .from(programs)
      .where(and(eq(programs.organizationId, organizationId), eq(programs.published, true))),
  )
  return new Map(rows.map(({ id, name }) => [id, name]))
})

const buildTable = Effect.fnUntraced(function* (
  organizationId: string,
  fields: readonly StoredField[],
  columnIds: readonly string[],
  rows: readonly ObjectRecordRow[],
) {
  const columns = columnIds.flatMap((id) => fields.filter((field) => field.id === id && isSiteField(field)))
  const linked = columns.some(({ reference_target }) => reference_target)
  const names = linked ? yield* loadPublishedPrograms(organizationId) : new Map<string, string>()
  const show = ({ id, reference_target }: StoredField, values: StoredValues) => {
    const value = values[id]
    if (!reference_target) return value
    return Predicate.isString(value) ? names.get(value) : undefined
  }
  const nameOfRow = ({ values, handle, id }: ObjectRecordRow) => nameOf({ fields: [...fields] }, values, handle ?? id)
  const table: Schemas['PageTable'] = {
    columns: columns.map(({ id, label, kind }) => ({ id, label, kind })),
    rows: [...rows]
      .sort((a, b) => nameOfRow(a).localeCompare(nameOfRow(b), undefined, { numeric: true }) || a.id.localeCompare(b.id))
      .map(({ values }) =>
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

const fitsPage = ({ filter }: NonNullable<StoredManifest['site_pages']>[number]) => ({ values }: ObjectRecordRow) => fitsFilter(filter, values)

export const loadPublicPage = Effect.fn('Apps.loadPublicPage')(function* (organizationId: string, name: PageName) {
  const { page, fields, rows } = yield* loadSitePage(organizationId, name)
  const shown: Schemas['PublicPage'] = {
    title: page.title,
    table: yield* buildTable(organizationId, fields, page.columns, rows.filter(fitsPage(page))),
    has_own_entries: page.own_entries !== undefined,
  }
  return shown
})

export const loadMemberPage = Effect.fn('Apps.loadMemberPage')(function* (organizationId: string, memberId: string, name: PageName) {
  const { page, fields, rows } = yield* loadSitePage(organizationId, name)
  if (!page.own_entries) return yield* notFound()
  const { member_field, columns } = page.own_entries
  return yield* buildTable(organizationId, fields, columns, rows.filter(({ values }) => values[member_field] === memberId))
})
