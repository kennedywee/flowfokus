import { Effect } from 'effect'
import type { Context } from 'hono'
import { type ApiError, apiError } from './errors.ts'

export const readOffset = Effect.fnUntraced(function* (c: Context): Effect.fn.Return<number, ApiError> {
  const text = c.req.query('offset') ?? '0'
  if (!/^\d{1,7}$/.test(text)) return yield* apiError(400, 'bad_request', 'offset must be a whole number.')
  return Number(text)
})
