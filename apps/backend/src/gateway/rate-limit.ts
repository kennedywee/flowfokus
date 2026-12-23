import type { Context, MiddlewareHandler } from 'hono'
import type { EnvBindings } from '../env.ts'
import { jsonError } from '../http/errors.ts'
import { matchesSecret } from '../http/secrets.ts'
import type { GatewayContext } from './runtime.ts'

type LimiterName = 'PUBLIC_RATE_LIMIT' | 'MEMBER_JOIN_RATE_LIMIT' | 'MEMBER_CHECKOUT_RATE_LIMIT'

const IPV4_RE = /^(\d{1,3}\.){3}\d{1,3}$/
const IPV6_RE = /^[0-9a-fA-F:.]{2,45}$/

function isIpAddress(value: string): boolean {
  return IPV4_RE.test(value) || (value.includes(':') && IPV6_RE.test(value))
}

export function clientIp(c: Context<GatewayContext>, env: EnvBindings): string {
  const forwarded = c.req.header('Flowfokus-Client-IP')?.trim() ?? ''
  const sent = c.req.header('Flowfokus-Worker-Secret')
  const trusted = matchesSecret(sent, env.WORKER_SECRET) || matchesSecret(sent, env.WORKER_SECRET_PREVIOUS)
  if (trusted && isIpAddress(forwarded)) {
    return forwarded
  }
  return c.req.header('CF-Connecting-IP') ?? 'unknown'
}

export function rateLimit(
  name: LimiterName,
  keyFor: (c: Context<GatewayContext>) => string | undefined,
): MiddlewareHandler<GatewayContext> {
  return async (c, next) => {
    const limiter = c.env[name]
    const key = keyFor(c)
    if (limiter && key) {
      const { success } = await limiter.limit({ key: `${name}:${key}` })
      if (!success) return jsonError(c, 429, 'rate_limited', 'Too many requests. Try again in a minute.')
    }
    await next()
  }
}
