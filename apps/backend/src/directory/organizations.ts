import { and, eq } from 'drizzle-orm'
import { Effect } from 'effect'
import { apiError } from '../http/errors.ts'
import { Directory } from './client.ts'
import { gymSiteFeatureEnabledJoin } from './features.ts'
import { features, organizations } from './schema.ts'

const notFound = () => apiError(404, 'not_found', 'The organization was not found.')

export const requireOrganization = Effect.fn('Directory.requireOrganization')(function* (slug: string) {
  const directory = yield* Directory
  const [organization] = yield* directory.query((db) =>
    db.select().from(organizations).where(eq(organizations.slug, slug)).limit(1),
  )
  return organization ?? (yield* notFound())
})

export const findOrganization = Effect.fn('Directory.findOrganization')(function* (id: string) {
  const directory = yield* Directory
  const [organization] = yield* directory.query((db) =>
    db.select().from(organizations).where(eq(organizations.id, id)).limit(1),
  )
  return organization ?? (yield* notFound())
})

export const requireGymSiteOrganization = Effect.fn('Directory.requireGymSiteOrganization')(function* (
  slug: string,
  options: { published: boolean },
) {
  const directory = yield* Directory
  const [match] = yield* directory.query((db) =>
    db
      .select({ organization: organizations })
      .from(organizations)
      .innerJoin(features, gymSiteFeatureEnabledJoin())
      .where(and(eq(organizations.slug, slug), options.published ? eq(organizations.published, true) : undefined))
      .limit(1),
  )
  return match?.organization ?? (yield* notFound())
})

export const updateOrganization = Effect.fn('Directory.updateOrganization')(function* (
  organizationId: string,
  updates: { timezone?: string; published?: boolean },
  nowIso: string,
) {
  const directory = yield* Directory
  const [organization] = yield* directory.query((db) =>
    db
      .update(organizations)
      .set({ ...updates, updatedAt: nowIso })
      .where(eq(organizations.id, organizationId))
      .returning(),
  )
  return organization ?? (yield* notFound())
})
