import type { Context } from 'hono'
import { jsonError } from '../http/errors.ts'
import type { GatewayContext } from './runtime.ts'

export function forwardToOrganization(c: Context<GatewayContext>): Response | Promise<Response> {
  const caller = c.get('caller')
  if (!caller) return jsonError(c, 500, 'internal_error', 'Something went wrong.')
  return c.env.ORGANIZATIONS.getByName(caller.organization.id).handle(c.req.raw, caller)
}
