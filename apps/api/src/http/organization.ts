import { and, eq, or } from 'drizzle-orm'
import type { MiddlewareHandler } from 'hono'
import { features, organizations } from '../db/schema.ts'
import type { AppContext, OrganizationRow } from '../env.ts'
import { ApiError } from './errors.ts'

export const ORGANIZATION_HEADER = 'Flowfokus-Organization'

export const requirePublicOrganization: MiddlewareHandler<AppContext> = async (c, next) => {
  const raw = c.req.header(ORGANIZATION_HEADER)?.trim().toLowerCase() ?? ''
  if (!raw) {
    throw new ApiError(
      400,
      'organization_required',
      `Send the ${ORGANIZATION_HEADER} header with the gym slug.`,
    )
  }

  const db = c.get('db')
  const rows = await db
    .select({ organization: organizations })
    .from(organizations)
    .innerJoin(
      features,
      and(
        eq(features.organizationId, organizations.id),
        eq(features.key, 'gym_site'),
        or(eq(features.state, 'on'), and(eq(features.state, 'labs'), eq(features.enabled, true))),
      ),
    )
    .where(and(eq(organizations.slug, raw), eq(organizations.published, true)))
    .limit(1)

  const match = rows[0]?.organization
  if (!match) {
    throw new ApiError(404, 'not_found', 'The organization was not found.')
  }

  c.set('organization', match)
  await next()
}

export function getOrganization(org: OrganizationRow | undefined): OrganizationRow {
  if (!org) {
    throw new ApiError(500, 'internal_error', 'Something went wrong.')
  }
  return org
}
