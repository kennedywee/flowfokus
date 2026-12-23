import { and, asc, eq, isNull } from 'drizzle-orm'
import { Effect } from 'effect'
import { Database } from '../db/client.ts'
import { apps, appVersions } from '../db/schema.ts'

export const loadLiveApps = Effect.fn('Apps.loadLiveApps')(function* (organizationId: string) {
  const database = yield* Database
  return yield* database.query((db) =>
    db
      .select({ appId: apps.id, slug: apps.slug, manifest: appVersions.manifest })
      .from(apps)
      .innerJoin(
        appVersions,
        and(eq(appVersions.organizationId, apps.organizationId), eq(appVersions.appId, apps.id), eq(appVersions.status, 'live')),
      )
      .where(and(eq(apps.organizationId, organizationId), isNull(apps.archivedAt)))
      .orderBy(asc(apps.slug)),
  )
})
