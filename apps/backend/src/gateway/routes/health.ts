import type { Schemas } from '@flowfokus/api'
import { Effect } from 'effect'
import { Hono } from 'hono'
import { Directory } from '../../directory/client.ts'
import { jsonError } from '../../http/errors.ts'
import { effectHandler, type GatewayContext } from '../runtime.ts'

export const healthRoutes = new Hono<GatewayContext>()

healthRoutes.get('/up', (c) => {
  const body: Schemas['HealthResponse'] = { data: { status: 'ok' } }
  return c.json(body)
})

healthRoutes.get(
  '/ready',
  effectHandler((c) =>
    Effect.gen(function* () {
      const directory = yield* Directory
      yield* directory.ping
      const body: Schemas['HealthResponse'] = { data: { status: 'ok' } }
      return c.json(body)
    }).pipe(
      Effect.catchTag('DirectoryError', () =>
        Effect.succeed(jsonError(c, 503, 'database_unavailable', 'The database is not available.')),
      ),
    ),
  ),
)
