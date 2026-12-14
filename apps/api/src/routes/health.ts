import type { Schemas } from '@flowfokus/api'
import { Effect } from 'effect'
import { Hono } from 'hono'
import { Database } from '../db/client.ts'
import type { AppContext } from '../env.ts'
import { jsonError } from '../http/errors.ts'
import { effectHandler } from '../http/runtime.ts'

export const healthRoutes = new Hono<AppContext>()

healthRoutes.get('/up', (c) => {
  const body: Schemas['HealthResponse'] = { data: { status: 'ok' } }
  return c.json(body)
})

healthRoutes.get(
  '/ready',
  effectHandler((c) =>
    Effect.gen(function* () {
      const database = yield* Database
      yield* database.ping
      const body: Schemas['HealthResponse'] = { data: { status: 'ok' } }
      return c.json(body)
    }).pipe(
      Effect.catchTag('DatabaseError', () =>
        Effect.succeed(jsonError(c, 503, 'database_unavailable', 'The database is not available.')),
      ),
    ),
  ),
)
