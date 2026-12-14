import { and, eq } from 'drizzle-orm'
import { Effect } from 'effect'
import { Database } from '../db/client.ts'
import { features, organizations } from '../db/schema.ts'
import { gymSiteFeatureEnabledJoin } from '../domain/queries.ts'
import type { OrganizationRow } from '../env.ts'
import { type ApiError, apiError } from './errors.ts'
import { effectMiddleware } from './runtime.ts'

export const ORGANIZATION_HEADER = 'Flowfokus-Organization'

export const requirePublicOrganization = effectMiddleware((c) =>
  Effect.gen(function* () {
    const raw = c.req.header(ORGANIZATION_HEADER)?.trim().toLowerCase() ?? ''
    if (!raw) {
      return yield* apiError(
        400,
        'organization_required',
        `Send the ${ORGANIZATION_HEADER} header with the gym slug.`,
      )
    }

    const database = yield* Database
    const rows = yield* database.query((db) =>
      db
        .select({ organization: organizations })
        .from(organizations)
        .innerJoin(features, gymSiteFeatureEnabledJoin())
        .where(and(eq(organizations.slug, raw), eq(organizations.published, true)))
        .limit(1),
    )

    const match = rows[0]?.organization
    if (!match) {
      return yield* apiError(404, 'not_found', 'The organization was not found.')
    }

    c.set('organization', match)
  }),
)

export const getOrganization = Effect.fnUntraced(function* (
  org: OrganizationRow | undefined,
): Effect.fn.Return<OrganizationRow, ApiError> {
  if (!org) {
    return yield* apiError(500, 'internal_error', 'Something went wrong.')
  }
  return org
})
