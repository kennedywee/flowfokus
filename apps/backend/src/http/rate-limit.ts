import type { Context, MiddlewareHandler } from 'hono'
import type { AppContext, EnvBindings } from '../env.ts'
import { jsonError } from './errors.ts'

export interface RateLimitBinding {
  limit(options: { key: string }): Promise<{ success: boolean }>
}

type LimiterName = 'PUBLIC_RATE_LIMIT' | 'MEMBER_LINK_RATE_LIMIT' | 'MEMBER_CHECKOUT_RATE_LIMIT'

const IPV4_RE = /^(\d{1,3}\.){3}\d{1,3}$/
const IPV6_RE = /^[0-9a-fA-F:.]{2,45}$/
const MIN_SECRET_LENGTH = 32

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

function isIpAddress(value: string): boolean {
  return IPV4_RE.test(value) || (value.includes(':') && IPV6_RE.test(value))
}

export function clientIp(c: Context<AppContext>, env: EnvBindings): string {
  const secret = env.WORKER_SECRET ?? ''
  const sent = c.req.header('Flowfokus-Worker-Secret') ?? ''
  const forwarded = c.req.header('Flowfokus-Client-IP')?.trim() ?? ''
  if (secret.length >= MIN_SECRET_LENGTH && constantTimeEqual(sent, secret) && isIpAddress(forwarded)) {
    return forwarded
  }
  return c.req.header('CF-Connecting-IP') ?? 'unknown'
}

export function rateLimit(
  name: LimiterName,
  keyFor: (c: Context<AppContext>) => string | undefined,
): MiddlewareHandler<AppContext> {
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
