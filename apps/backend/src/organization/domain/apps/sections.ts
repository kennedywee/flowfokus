import type { Schemas } from '@flowfokus/api'
import { eq, min } from 'drizzle-orm'
import { Effect } from 'effect'
import { Database } from '../../db/client.ts'
import { appVersions } from '../../db/schema.ts'
import { requireRecord, type StoredScreen } from '../objects/index.ts'
import { type PageReader, showSections } from './pages.ts'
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
    return manifest ? [{ id: loaded.app.id, slug: loaded.app.slug, manifest }] : []
  })
  return live
    .sort((a, b) => (openedAt.get(a.id) ?? '').localeCompare(openedAt.get(b.id) ?? ''))
    .flatMap(({ id, slug, manifest }) => listSections({ appId: id, slug, manifest }))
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

export const loadAppPanels = Effect.fn('Apps.loadAppPanels')(function* (reader: PageReader, target: { screen: Schemas['ScreenName']; id: string }) {
  const { organizationId } = reader
  const screen = yield* requireRecord({ ...reader, ...target }, 'read')
  const sections = (yield* loadSections(organizationId)).filter((section) => section.target === target.screen)
  const panels: Schemas['AppPanel'][] = []
  for (const appId of new Set(sections.map((section) => section.appId))) {
    const own = sections.filter((section) => section.appId === appId)
    const shown = yield* showSections(reader, { appId, manifest: own[0]!.manifest }, own, target)
    for (const [index, { key, slug, manifest, panel }] of own.entries()) {
      const section = shown[index]
      if (section) panels.push({ key, app: slug, app_name: manifest.name, reference_field: panel.reference_field, ...section })
    }
  }
  return inOrder(panels, screen?.sectionOrder ?? [])
})
