import type { Schemas } from '@flowfokus/api'
import { Effect } from 'effect'
import { loadUserNames } from '../../../directory/staff.ts'
import { loadObjects, loadRuns } from '../objects/index.ts'
import { listChanges } from './changes.ts'
import { draftOf, liveOf, loadOpenApps, type LoadedApp, requireApp, shownManifest } from './store.ts'

function serializeSummary(loaded: LoadedApp): Schemas['AppSummary'] {
  const { app } = loaded
  const { name, icon } = shownManifest(loaded)
  return {
    id: app.id,
    slug: app.slug,
    purpose: app.purpose,
    name,
    icon,
    revision: app.revision,
    live_version: liveOf(loaded)?.number ?? null,
    has_draft: draftOf(loaded) !== undefined,
    archived_at: app.archivedAt,
    updated_at: app.updatedAt,
  }
}

export const loadApps = Effect.fn('Apps.loadApps')(function* (organizationId: string) {
  const summaries = (yield* loadOpenApps(organizationId)).map(serializeSummary)
  return summaries.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
})

const loadChanges = Effect.fn('Apps.loadChanges')(function* (loaded: LoadedApp) {
  const draft = draftOf(loaded)
  if (!draft) return []
  const objects = yield* loadObjects(loaded.app.organizationId)
  const counts = new Map(objects.map(({ definition, entries }) => [definition.type, entries]))
  return listChanges(liveOf(loaded)?.manifest, draft.manifest, counts)
})

export const loadAppRuns = Effect.fn('Apps.loadAppRuns')(function* (organizationId: string, appId: string) {
  const { app } = yield* requireApp(organizationId, appId)
  const runs: Schemas['AppRun'][] = yield* loadRuns(organizationId, app.id)
  return runs
})

export const loadAppDetail = Effect.fn('Apps.loadAppDetail')(function* (organizationId: string, appId: string) {
  const loaded = yield* requireApp(organizationId, appId)
  const shown = loaded.versions.filter(({ status }) => status !== 'discarded')
  const names = yield* loadUserNames(
    shown.flatMap(({ createdByUserId, appliedByUserId }) => [createdByUserId, appliedByUserId ?? createdByUserId]),
  )
  const live = liveOf(loaded)
  const detail: Schemas['AppDetail'] = {
    app: serializeSummary(loaded),
    live: live?.manifest ?? null,
    draft: draftOf(loaded)?.manifest ?? null,
    changes: yield* loadChanges(loaded),
    versions: shown.map((version) => ({
      number: version.number,
      status: version.status === 'live' && version !== live ? 'past' : version.status,
      source: version.source,
      restored_from: version.restoredFrom,
      created_by_name: names.get(version.createdByUserId) ?? null,
      applied_by_name: version.appliedByUserId ? (names.get(version.appliedByUserId) ?? null) : null,
      applied_at: version.appliedAt,
      created_at: version.createdAt,
    })),
  }
  return detail
})
