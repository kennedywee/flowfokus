import type { Permission, Schemas } from '@flowfokus/api'
import { eq, min } from 'drizzle-orm'
import { Effect } from 'effect'
import { isFeatureInEffect } from '../../../directory/features.ts'
import { Database } from '../../db/client.ts'
import { appVersions } from '../../db/schema.ts'
import { requireRecord, type StoredScreen } from '../objects/index.ts'
import { loadTables } from './pages.ts'
import { inOrder, listSections } from './panels.ts'
import { liveOf, loadOpenApps } from './store.ts'

const loadSections = Effect.fnUntraced(function* (organizationId: string) {
  const database = yield* Database
  const opened = yield* database.query((db) =>
    db
      .select({ appId: appVersions.appId, at: min(appVersions.appliedAt) })
      .from(appVersions)
      .where(eq(appVersions.organizationId, organizationId))
      .groupBy(appVersions.appId),
  )
  const openedAt = new Map(opened.map(({ appId, at }) => [appId, at ?? '']))
  const live = (yield* loadOpenApps(organizationId)).flatMap((loaded) => {
    const manifest = liveOf(loaded)?.manifest
    return manifest ? [{ id: loaded.app.id, manifest }] : []
  })
  return live
    .sort((a, b) => (openedAt.get(a.id) ?? '').localeCompare(openedAt.get(b.id) ?? ''))
    .flatMap(({ id, manifest }) => listSections(id, manifest))
})

export const describeScreens = Effect.fn('Apps.describeScreens')(function* (
  organizationId: string,
  screens: readonly StoredScreen[],
) {
  const sections = (yield* isFeatureInEffect(organizationId, 'apps')) ? yield* loadSections(organizationId) : []
  return screens.map(({ order, ...screen }): Schemas['ScreenFields'] => {
    const own = sections.filter(({ target }) => target === screen.screen)
    return {
      ...screen,
      sections: inOrder(own, order).map(({ key, panel, manifest }) => ({ key, title: panel.title, app_name: manifest.name })),
    }
  })
})

export const loadAppPanels = Effect.fn('Apps.loadAppPanels')(function* (target: {
  organizationId: string
  permissions: readonly Permission[]
  screen: Schemas['ScreenName']
  id: string
}) {
  const screen = yield* requireRecord(target, 'read')
  const sections = (yield* loadSections(target.organizationId)).filter((section) => section.target === target.screen)
  const tables = new Map<string, Effect.Success<ReturnType<typeof loadTables>>>()
  for (const { appId, manifest } of sections) {
    if (tables.has(appId)) continue
    const types = new Set(sections.filter((section) => section.appId === appId).map(({ panel }) => panel.object_type))
    tables.set(appId, yield* loadTables(target, appId, manifest, types))
  }
  return inOrder(sections, screen?.sectionOrder ?? []).flatMap(({ key, appId, manifest, panel }): Schemas['AppPanel'][] => {
    const { title, object_type, reference_field, columns } = panel
    const table = tables.get(appId)?.get(object_type)
    if (!table) return []
    const entries = table.entries.filter(({ values }) => values[reference_field] === target.id)
    return [{ key, app_name: manifest.name, reference_field, table: { ...table, title, columns, entries } }]
  })
})
