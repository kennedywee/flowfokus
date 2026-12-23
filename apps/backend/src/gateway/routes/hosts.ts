import { Effect } from 'effect'
import { Hono } from 'hono'
import { loadActiveStaff } from '../../directory/staff.ts'
import { getStaff, requirePermission } from '../auth.ts'
import { effectHandler, type GatewayContext } from '../runtime.ts'

export const hostRoutes = new Hono<GatewayContext>()

hostRoutes.get(
  '/hosts',
  requirePermission('programs:read'),
  effectHandler((c) =>
    Effect.gen(function* () {
      const { organization } = yield* getStaff(c)
      return c.json({ data: yield* loadActiveStaff(organization.id) })
    }),
  ),
)
