import { and, desc, eq, inArray, sql } from 'drizzle-orm'
import { Effect } from 'effect'
import { apiError } from '../../../http/errors.ts'
import { Database } from '../../db/client.ts'
import {
  type AppSource,
  type AppRow,
  apps,
  type AppVersionRow,
  appVersions,
  type StoredManifest,
} from '../../db/schema.ts'

export interface AppActor {
  userId: string
  source: Extract<AppSource, 'staff' | 'agent'>
}

export interface LoadedApp {
  app: AppRow
  versions: AppVersionRow[]
}

export const draftOf = ({ versions }: LoadedApp) => versions.find(({ status }) => status === 'draft')
export const lastLiveOf = ({ versions }: LoadedApp) => versions.find(({ status }) => status === 'live')
export const liveOf = (loaded: LoadedApp) => (loaded.app.archivedAt ? undefined : lastLiveOf(loaded))
export const isApplied = ({ appliedAt }: AppVersionRow) => appliedAt !== null

export function shownManifest(loaded: LoadedApp): StoredManifest {
  const shown = lastLiveOf(loaded) ?? draftOf(loaded) ?? loaded.versions[0]
  if (!shown) throw new Error('An app has no version.')
  return shown.manifest
}

export const loadOpenApps = Effect.fn('Apps.loadOpenApps')(function* (organizationId: string) {
  const database = yield* Database
  const rows = yield* database.query((db) =>
    db.select().from(apps).where(eq(apps.organizationId, organizationId)).orderBy(apps.slug),
  )
  const versions = yield* database.query((db) =>
    db
      .select()
      .from(appVersions)
      .where(
        and(eq(appVersions.organizationId, organizationId), inArray(appVersions.status, ['draft', 'live'])),
      ),
  )
  return rows
    .map((app): LoadedApp => ({ app, versions: versions.filter(({ appId }) => appId === app.id) }))
    .filter((loaded) => loaded.versions.length > 0)
})

export const requireApp = Effect.fn('Apps.requireApp')(function* (organizationId: string, appId: string) {
  const database = yield* Database
  const [app] = yield* database.query((db) =>
    db
      .select()
      .from(apps)
      .where(and(eq(apps.organizationId, organizationId), eq(apps.id, appId)))
      .limit(1),
  )
  if (!app) return yield* apiError(404, 'not_found', 'The record was not found.')
  const versions = yield* database.query((db) =>
    db
      .select()
      .from(appVersions)
      .where(and(eq(appVersions.organizationId, organizationId), eq(appVersions.appId, app.id)))
      .orderBy(desc(appVersions.number)),
  )
  return { app, versions } satisfies LoadedApp
})

export const requireAppAt = Effect.fnUntraced(function* (organizationId: string, appId: string, revision: unknown) {
  const loaded = yield* requireApp(organizationId, appId)
  if (loaded.app.revision === revision) return loaded
  return yield* apiError(409, 'version_conflict', 'Someone changed this app. Load it again.')
})

export const touchApp = Effect.fnUntraced(function* (
  app: AppRow,
  nowIso: string,
  change: Partial<Pick<AppRow, 'archivedAt' | 'purpose'>> = {},
) {
  const database = yield* Database
  yield* database.query((db) =>
    db
      .update(apps)
      .set({ ...change, revision: sql`${apps.revision} + 1`, updatedAt: nowIso })
      .where(and(eq(apps.organizationId, app.organizationId), eq(apps.id, app.id))),
  )
})

export const changeVersion = Effect.fnUntraced(function* (
  version: AppVersionRow,
  change: Partial<Omit<AppVersionRow, 'id' | 'organizationId' | 'appId'>>,
) {
  const database = yield* Database
  yield* database.query((db) =>
    db
      .update(appVersions)
      .set(change)
      .where(and(eq(appVersions.organizationId, version.organizationId), eq(appVersions.id, version.id))),
  )
})
