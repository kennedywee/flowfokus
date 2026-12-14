import type { Schemas } from '@flowfokus/api'
import { Hono } from 'hono'
import type { AppContext } from '../env.ts'
import { jsonError } from '../http/errors.ts'

export const healthRoutes = new Hono<AppContext>()

healthRoutes.get('/up', (c) => {
  const body: Schemas['HealthResponse'] = { data: { status: 'ok' } }
  return c.json(body)
})

healthRoutes.get('/ready', async (c) => {
  try {
    await c.env.DB.prepare('SELECT 1').first()
    const body: Schemas['HealthResponse'] = { data: { status: 'ok' } }
    return c.json(body)
  } catch {
    return jsonError(c, 503, 'database_unavailable', 'The database is not available.')
  }
})
