import { Hono } from 'hono'
import { Effect } from 'effect'
import { eq } from 'drizzle-orm'
import { Directory } from '../directory/client.ts'
import { findOrganization } from '../directory/organizations.ts'
import { users } from '../directory/schema.ts'
import type { EnvBindings } from '../env.ts'
import { ApiError, jsonError, renderApiError } from '../http/errors.ts'
import type { AgentCaller, StaffCaller } from '../organization/caller.ts'
import { forwardToOrganization } from './forward.ts'
import { featureRoutes } from './routes/features.ts'
import { teamRoutes } from './routes/team.ts'
import { createGatewayRuntime, type GatewayContext } from './runtime.ts'

export interface StaffRequest {
  method: string
  path: string
  body?: unknown
  key?: string
}

export type StaffAnswer = { ok: true; data: unknown } | { ok: false; message: string; details: Record<string, string[]> }

const FAILED: StaffAnswer = { ok: false, message: 'Something went wrong.', details: {} }

async function readAnswer(response: Response): Promise<StaffAnswer> {
  const body = (await response.json().catch(() => null)) as {
    data?: unknown
    error?: { message: string; details?: Record<string, string[]> }
  } | null
  if (response.ok) return { ok: true, data: body?.data ?? null }
  return body?.error ? { ok: false, message: body.error.message, details: body.error.details ?? {} } : FAILED
}

// WHY: The caller is known already, so this skips the sign-in. Each route still checks the permissions of the caller.
export async function askAsStaff(
  { env, runtime }: { env: EnvBindings; runtime: GatewayContext['Variables']['runtime'] },
  caller: StaffCaller,
  { method, path, body, key }: StaffRequest,
): Promise<StaffAnswer> {
  const app = new Hono<GatewayContext>()
  app.use('*', async (c, next) => {
    c.set('runtime', runtime)
    c.set('caller', caller)
    await next()
  })
  app.route('/staff', featureRoutes)
  app.route('/staff', teamRoutes)
  app.all('/staff/*', forwardToOrganization)
  app.onError((error, c) => {
    if (error instanceof ApiError) return renderApiError(c, error)
    console.error(error)
    return jsonError(c, 500, 'internal_error', 'Something went wrong.')
  })
  const request = new Request(`https://assistant.internal${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(key && { 'Idempotency-Key': key }) },
    ...(method !== 'GET' && { body: JSON.stringify(body ?? {}) }),
  })
  return readAnswer(await app.fetch(request, env))
}

const loadStaffCaller = Effect.fnUntraced(function* ({ organizationId, userId, permissions }: AgentCaller) {
  const directory = yield* Directory
  const organization = yield* findOrganization(organizationId)
  const [user] = yield* directory.query((db) => db.select().from(users).where(eq(users.id, userId)).limit(1))
  if (!organization || !user || user.workosDeletedAt !== null) return null
  return { area: 'staff' as const, organization, user, permissions: [...permissions], demo: false }
})

export type AskAsStaff = (request: StaffRequest) => Promise<StaffAnswer>

export async function withStaff<T>(
  env: EnvBindings,
  now: () => Date,
  agent: AgentCaller,
  work: (ask: AskAsStaff) => Promise<T>,
): Promise<T | null> {
  const runtime = createGatewayRuntime(env, now)
  try {
    const caller = await runtime.runPromise(loadStaffCaller(agent))
    return caller && (await work((request) => askAsStaff({ env, runtime }, caller, request)))
  } finally {
    await runtime.dispose()
  }
}
