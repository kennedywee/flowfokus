import type { Schemas } from '@flowfokus/api'
import { and, asc, eq, isNotNull, isNull } from 'drizzle-orm'
import { Effect } from 'effect'
import { Hono } from 'hono'
import { Directory } from '../../directory/client.ts'
import { organizationMemberships, organizations } from '../../directory/schema.ts'
import { apiError } from '../../http/errors.ts'
import { authenticateSession } from '../auth.ts'
import { effectHandler, type GatewayContext } from '../runtime.ts'

export const membershipRoutes = new Hono<GatewayContext>()

membershipRoutes.get(
  '/memberships',
  authenticateSession,
  effectHandler((c) =>
    Effect.gen(function* () {
      const directory = yield* Directory
      const session = c.get('session')
      if (!session) return yield* apiError(500, 'internal_error', 'Something went wrong.')
      const { claims, user } = session

      const rows = yield* directory.query((db) =>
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

      const visible = claims.demo
        ? rows.filter((row) => row.organization.workosId === claims.organizationWorkosId)
        : rows
      const data: Schemas['StaffMembership'][] = visible.map(({ membership, organization }) => ({
        slug: organization.slug,
        name: organization.name,
        workos_organization_id: organization.workosId ?? '',
        role: membership.role,
      }))
      return c.json({ data })
    }),
  ),
)
