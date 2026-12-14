import { DateTime, Effect } from 'effect'
import { type EnvBindings, isLocalEnv } from '../../env.ts'
import { apiError } from '../../http/errors.ts'

const WEBHOOK_TOLERANCE_MS = 180_000
const MIN_SECRET_LENGTH = 16

export function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  }
  return diff === 0
}

const hmacSha256Hex = Effect.fnUntraced(function* (secret: string, message: string) {
  return yield* Effect.promise(async () => {
    const key = await crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode(secret),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign'],
    )
    const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message))
    return Array.from(new Uint8Array(mac))
      .map((byte) => byte.toString(16).padStart(2, '0'))
      .join('')
  })
})

export async function signWorkosWebhook(body: string, secret: string, at: Date): Promise<string> {
  const timestamp = at.getTime()
  const digest = await Effect.runPromise(hmacSha256Hex(secret, `${timestamp}.${body}`))
  return `t=${timestamp}, v1=${digest}`
}

export function makeWebhookVerifier(env: EnvBindings) {
  const requireWebhookSecret = Effect.gen(function* () {
    const secret = env.WORKOS_WEBHOOK_SECRET ?? ''
    if (!secret) {
      return yield* apiError(
        503,
        'workos_unavailable',
        'WORKOS_WEBHOOK_SECRET is not set. WorkOS webhooks are turned off.',
      )
    }
    if (secret.length < MIN_SECRET_LENGTH) {
      return yield* apiError(503, 'workos_unavailable', 'WORKOS_WEBHOOK_SECRET is too short.')
    }
    if (!isLocalEnv(env) && env.WORKOS_VERIFIED !== 'true') {
      return yield* apiError(
        503,
        'workos_unavailable',
        'WorkOS is not verified for this environment yet. Webhooks stay turned off.',
      )
    }
    return secret
  }).pipe(Effect.withSpan('Workos.requireWebhookSecret'))

  const verifyWebhookSignature = Effect.fn('Workos.verifyWebhookSignature')(function* (
    body: string,
    header: string | undefined,
    secret: string,
  ) {
    if (!header || !header.trim()) {
      return yield* apiError(400, 'bad_request', 'Send the WorkOS-Signature header.')
    }
    const pairs = header.split(',').map((part) => {
      const idx = part.indexOf('=')
      return idx === -1 ? [part.trim(), ''] : [part.slice(0, idx).trim(), part.slice(idx + 1).trim()]
    })
    const timestamp = pairs.find(([k]) => k === 't')?.[1] ?? ''
    const signatures = pairs
      .filter(([k, v]) => k === 'v1' && v !== undefined && /^[0-9a-fA-F]{64}$/.test(v))
      .map(([, v]) => (v ?? '').toLowerCase())

    if (!/^\d{1,15}$/.test(timestamp) || signatures.length === 0) {
      return yield* apiError(400, 'bad_request', 'The WorkOS-Signature header is malformed.')
    }

    const now = yield* DateTime.now
    const issuedAtMs = Number.parseInt(timestamp, 10)
    if (Math.abs(DateTime.toEpochMillis(now) - issuedAtMs) > WEBHOOK_TOLERANCE_MS) {
      return yield* apiError(400, 'bad_request', 'The webhook timestamp is outside the allowed window.')
    }

    const expected = yield* hmacSha256Hex(secret, `${timestamp}.${body}`)
    if (!signatures.some((sig) => constantTimeEqual(sig, expected))) {
      return yield* apiError(400, 'bad_request', 'The webhook signature does not match.')
    }
  })

  return { requireWebhookSecret, verifyWebhookSignature }
}
