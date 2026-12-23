import type { Permission, Schemas } from '@flowfokus/api'
import { Effect } from 'effect'
import { requireRecord, type StoredScreen } from '../objects/index.ts'
import { loadTables } from './pages.ts'
import { inOrder, listPanels, sectionKey } from './panels.ts'
import { liveOf, loadOpenApps } from './store.ts'

const loadSections = Effect.fnUntraced(function* (organizationId: string) {
  return (yield* loadOpenApps(organizationId)).flatMap((loaded) => {
    const manifest = liveOf(loaded)?.manifest
    if (!manifest) return []
    return listPanels(manifest).map(({ target, panel }) => ({ key: sectionKey(loaded.app.id, panel), appId: loaded.app.id, target, panel, manifest }))
  })
})

export const describeScreens = Effect.fn('Apps.describeScreens')(function* (
  organizationId: string,
  screens: readonly StoredScreen[],
) {
  const sections = yield* loadSections(organizationId)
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
  return inOrder(sections, screen?.sectionOrder ?? []).flatMap(({ appId, manifest, panel }): Schemas['AppPanel'][] => {
    const { title, object_type, reference_field, columns } = panel
    const table = tables.get(appId)?.get(object_type)
    if (!table) return []
    const entries = table.entries.filter(({ values }) => values[reference_field] === target.id)
    return [{ app_name: manifest.name, reference_field, table: { ...table, title, columns, entries } }]
  })
})
