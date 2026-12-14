import type { Context } from 'hono'
import type { AppContext } from '../env.ts'
import { ApiError } from './errors.ts'

const KEY_RE = /^[\x20-\x7E]{8,255}$/

export function requireIdempotencyKey(c: Context<AppContext>): string {
  const key = c.req.header('Idempotency-Key') ?? ''
  if (!key.trim()) {
    throw new ApiError(400, 'idempotency_key_required', 'Send an Idempotency-Key header.')
  }
  if (!KEY_RE.test(key)) {
    throw new ApiError(400, 'bad_request', 'Idempotency-Key must be 8 to 255 printable ASCII characters.')
  }
  return key
}

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize)
  if (typeof value === 'object' && value !== null) {
    const sorted: Record<string, unknown> = {}
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      const entry = (value as Record<string, unknown>)[key]
      if (entry !== undefined) sorted[key] = canonicalize(entry)
    }
    return sorted
  }
  return value
}

export async function requestFingerprint(payload: unknown): Promise<string> {
  const encoded = new TextEncoder().encode(JSON.stringify(canonicalize(payload)))
  const digest = await crypto.subtle.digest('SHA-256', encoded)
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('')
}

export function assertSameFingerprint(existingFingerprint: string | null, expectedFingerprint: string): void {
  if (existingFingerprint !== expectedFingerprint) {
    throw new ApiError(409, 'idempotency_key_reused', 'This Idempotency-Key was already used with a different request.')
  }
}

export async function readJsonObject(c: Context<AppContext>): Promise<Record<string, unknown>> {
  let raw: unknown
  try {
    raw = await c.req.json()
  } catch {
    throw new ApiError(400, 'bad_request', 'The request body is not valid JSON.')
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new ApiError(400, 'bad_request', 'The request body must be a JSON object.')
  }
  return raw as Record<string, unknown>
}

export async function readOptionalJsonObject(c: Context<AppContext>): Promise<Record<string, unknown>> {
  const text = await c.req.text()
  if (!text.trim()) return {}
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    throw new ApiError(400, 'bad_request', 'The request body is not valid JSON.')
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new ApiError(400, 'bad_request', 'The request body must be a JSON object.')
  }
  return raw as Record<string, unknown>
}
