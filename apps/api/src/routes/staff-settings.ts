import type { Schemas } from '@flowfokus/api'
import { and, asc, eq, isNotNull, isNull } from 'drizzle-orm'
import { Effect } from 'effect'
import { Hono } from 'hono'
import { Database } from '../db/client.ts'
import { organizationMemberships, organizations } from '../db/schema.ts'
import type { AppContext } from '../env.ts'
import { getActor, requireStaffUser } from '../http/auth.ts'
import { effectHandler } from '../http/runtime.ts'
import { staffFeatureRoutes } from './staff-settings/features.ts'
import { staffOrganizationRoutes } from './staff-settings/organization.ts'
import { staffOverviewRoutes } from './staff-settings/overview.ts'
import { staffTeamRoutes } from './staff-settings/team.ts'

export const staffMembershipsRoute = new Hono<AppContext>()

staffMembershipsRoute.get(
  '/memberships',
  requireStaffUser,
  effectHandler((c) =>
    Effect.gen(function* () {
      const database = yield* Database
      const user = yield* getActor(c)
      const claims = c.get('claims')

      const rows = yield* database.query((db) =>
        db
          .select({ membership: organizationMemberships, organization: organizations })
          .from(organizationMemberships)
          .innerJoin(organizations, eq(organizations.id, organizationMemberships.organizationId))
          .where(
            and(
              eq(organizationMemberships.userId, user.id),
              eq(organizationMemberships.status, 'active'),
              isNull(organizationMemberships.workosDeletedAt),
              isNotNull(organizations.workosId),
              isNull(organizations.workosDeletedAt),
            ),
          )
          .orderBy(asc(organizations.name)),
      )

      const filtered = claims?.demo
        ? rows.filter((row) => row.organization.workosId === claims.organizationWorkosId)
        : rows

      const data: Schemas['StaffMembership'][] = filtered.map(({ membership, organization }) => ({
        slug: organization.slug,
        name: organization.name,
        workos_organization_id: organization.workosId ?? '',
        role: membership.role,
      }))

      return c.json({ data })
    }),
  ),
)

export const staffSettingsRoutes = new Hono<AppContext>()

staffSettingsRoutes.route('/', staffOrganizationRoutes)
staffSettingsRoutes.route('/', staffFeatureRoutes)
staffSettingsRoutes.route('/', staffOverviewRoutes)
staffSettingsRoutes.route('/', staffTeamRoutes)
