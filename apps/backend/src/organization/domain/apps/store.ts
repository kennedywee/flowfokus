import { and, desc, eq, inArray, sql } from 'drizzle-orm'
import { Effect } from 'effect'
import { apiError } from '../../../http/errors.ts'
import { Database } from '../../db/client.ts'
import {
  type AppSource,
  type GymAppRow,
  gymApps,
  type GymAppVersionRow,
  gymAppVersions,
  type StoredManifest,
} from '../../db/schema.ts'

export interface AppActor {
  userId: string
  source: Extract<AppSource, 'staff' | 'agent'>
}

export interface LoadedApp {
  app: GymAppRow
  versions: GymAppVersionRow[]
}

export const draftOf = ({ versions }: LoadedApp) => versions.find(({ status }) => status === 'draft')
export const lastLiveOf = ({ versions }: LoadedApp) => versions.find(({ status }) => status === 'live')
export const liveOf = (loaded: LoadedApp) => (loaded.app.archivedAt ? undefined : lastLiveOf(loaded))
export const isApplied = ({ appliedAt }: GymAppVersionRow) => appliedAt !== null

export function shownManifest(loaded: LoadedApp): StoredManifest {
  const shown = lastLiveOf(loaded) ?? draftOf(loaded) ?? loaded.versions[0]
  if (!shown) throw new Error('An app has no version.')
  return shown.manifest
}

export const loadOpenApps = Effect.fn('Apps.loadOpenApps')(function* (organizationId: string) {
  const database = yield* Database
  const apps = yield* database.query((db) =>
    db.select().from(gymApps).where(eq(gymApps.organizationId, organizationId)).orderBy(gymApps.slug),
  )
  const versions = yield* database.query((db) =>
    db
      .select()
      .from(gymAppVersions)
      .where(
        and(eq(gymAppVersions.organizationId, organizationId), inArray(gymAppVersions.status, ['draft', 'live'])),
      ),
  )
  return apps
    .map((app): LoadedApp => ({ app, versions: versions.filter(({ appId }) => appId === app.id) }))
    .filter((loaded) => loaded.versions.length > 0)
})

export const requireApp = Effect.fn('Apps.requireApp')(function* (organizationId: string, appId: string) {
  const database = yield* Database
  const [app] = yield* database.query((db) =>
    db
      .select()
      .from(gymApps)
      .where(and(eq(gymApps.organizationId, organizationId), eq(gymApps.id, appId)))
      .limit(1),
  )
  if (!app) return yield* apiError(404, 'not_found', 'The record was not found.')
  const versions = yield* database.query((db) =>
    db
      .select()
      .from(gymAppVersions)
      .where(and(eq(gymAppVersions.organizationId, organizationId), eq(gymAppVersions.appId, app.id)))
      .orderBy(desc(gymAppVersions.number)),
  )
  return { app, versions } satisfies LoadedApp
})

export const requireAppAt = Effect.fnUntraced(function* (organizationId: string, appId: string, revision: unknown) {
  const loaded = yield* requireApp(organizationId, appId)
  if (loaded.app.revision === revision) return loaded
  return yield* apiError(409, 'version_conflict', 'Someone changed this app. Load it again.')
})

export const touchApp = Effect.fnUntraced(function* (
  app: GymAppRow,
  nowIso: string,
  change: Partial<Pick<GymAppRow, 'archivedAt'>> = {},
) {
  const database = yield* Database
  yield* database.query((db) =>
    db
      .update(gymApps)
      .set({ ...change, revision: sql`${gymApps.revision} + 1`, updatedAt: nowIso })
      .where(and(eq(gymApps.organizationId, app.organizationId), eq(gymApps.id, app.id))),
  )
})

export const changeVersion = Effect.fnUntraced(function* (
  version: GymAppVersionRow,
  change: Partial<Omit<GymAppVersionRow, 'id' | 'organizationId' | 'appId'>>,
) {
  const database = yield* Database
  yield* database.query((db) =>
    db
      .update(gymAppVersions)
      .set(change)
      .where(and(eq(gymAppVersions.organizationId, version.organizationId), eq(gymAppVersions.id, version.id))),
  )
})
