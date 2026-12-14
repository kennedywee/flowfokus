import { Effect, Option, Predicate, Schema } from 'effect'
import type { Context } from 'hono'
import { guardViolated } from '../db/client.ts'
import type { AppContext } from '../env.ts'
import { type ApiError, apiError } from './errors.ts'

const KEY_RE = /^[\x20-\x7E]{8,255}$/
const JsonRecordSchema = Schema.Record(Schema.String, Schema.Unknown)
const decodeJsonRecord = Schema.decodeUnknownOption(JsonRecordSchema)
const decodeJsonRecordString = Schema.decodeUnknownOption(Schema.fromJsonString(JsonRecordSchema))

export const requireIdempotencyKey = Effect.fnUntraced(function* (
  c: Context<AppContext>,
): Effect.fn.Return<string, ApiError> {
  const key = c.req.header('Idempotency-Key') ?? ''
  if (!key.trim()) {
    return yield* apiError(400, 'idempotency_key_required', 'Send an Idempotency-Key header.')
  }
  if (!KEY_RE.test(key)) {
    return yield* apiError(400, 'bad_request', 'Idempotency-Key must be 8 to 255 printable ASCII characters.')
  }
  return key
})

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize)
  if (Predicate.isObject(value)) {
    const record = value as Record<string, unknown>
    const sorted: Record<string, unknown> = {}
    for (const key of Object.keys(record).sort()) {
      const entry = record[key]
      if (entry !== undefined) sorted[key] = canonicalize(entry)
    }
    return sorted
  }
  return value
}

export const requestFingerprint = Effect.fnUntraced(function* (payload: unknown) {
  return yield* Effect.promise(async () => {
    const encoded = new TextEncoder().encode(JSON.stringify(canonicalize(payload)))
    const digest = await crypto.subtle.digest('SHA-256', encoded)
    return Array.from(new Uint8Array(digest))
      .map((byte) => byte.toString(16).padStart(2, '0'))
      .join('')
  })
})

export const replayOnKeyCollision = <A, E, R>(self: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
  self.pipe(Effect.retry({ times: 1, while: guardViolated('idempotency_key') }))

export const assertSameFingerprint = Effect.fnUntraced(function* (
  existingFingerprint: string | null,
  expectedFingerprint: string,
): Effect.fn.Return<void, ApiError> {
  if (existingFingerprint !== expectedFingerprint) {
    return yield* apiError(
      409,
      'idempotency_key_reused',
      'This Idempotency-Key was already used with a different request.',
    )
  }
})

export const readJsonObject = Effect.fnUntraced(function* (
  c: Context<AppContext>,
): Effect.fn.Return<Record<string, unknown>, ApiError> {
  const raw = yield* Effect.tryPromise({
    try: () => c.req.json<unknown>(),
    catch: () => apiError(400, 'bad_request', 'The request body is not valid JSON.'),
  })
  const decoded = decodeJsonRecord(raw)
  if (Option.isNone(decoded)) {
    return yield* apiError(400, 'bad_request', 'The request body must be a JSON object.')
  }
  return decoded.value
})

export const readOptionalJsonObject = Effect.fnUntraced(function* (
  c: Context<AppContext>,
): Effect.fn.Return<Record<string, unknown>, ApiError> {
  const text = yield* Effect.promise(() => c.req.text())
  if (!text.trim()) return {}
  const parsed = yield* Effect.try({
    try: () => JSON.parse(text) as unknown,
    catch: () => apiError(400, 'bad_request', 'The request body is not valid JSON.'),
  })
  const decoded = decodeJsonRecord(parsed)
  if (Option.isNone(decoded)) {
    return yield* apiError(400, 'bad_request', 'The request body must be a JSON object.')
  }
  return decoded.value
})

export function parseJsonRecordString(text: string): Option.Option<Record<string, unknown>> {
  return decodeJsonRecordString(text)
}
