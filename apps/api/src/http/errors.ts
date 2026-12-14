import type { ErrorCode, Schemas } from '@flowfokus/api'
import type { Context } from 'hono'
import type { ContentfulStatusCode } from 'hono/utils/http-status'
import type { AppContext } from '../env.ts'

export class ApiError extends Error {
  readonly status: ContentfulStatusCode
  readonly code: ErrorCode
  readonly details?: Record<string, string[]>

  constructor(
    status: ContentfulStatusCode,
    code: ErrorCode,
    message: string,
    details?: Record<string, string[]>,
  ) {
    super(message)
    this.status = status
    this.code = code
    this.details = details
  }
}

export function jsonError(
  c: Context<AppContext>,
  status: ContentfulStatusCode,
  code: ErrorCode,
  message: string,
  details?: Record<string, string[]>,
): Response {
  const body: Schemas['ErrorResponse'] = {
    error: details ? { code, message, details } : { code, message },
  }
  return c.json(body, status)
}

export function mapDatabaseError(error: unknown): ApiError | null {
  const message = error instanceof Error ? error.message : String(error)
  if (message.includes('occurrence_full')) {
    return new ApiError(422, 'occurrence_full', 'This time is full.')
  }
  if (message.includes('refund_exceeds_payment')) {
    return new ApiError(422, 'refund_exceeds_payment', 'Refund exceeds the recorded payment.')
  }
  if (message.includes('membership_periods_no_overlap')) {
    return new ApiError(422, 'validation_failed', 'Membership periods cannot overlap.')
  }
  if (message.includes('price terms are immutable')) {
    return new ApiError(422, 'validation_failed', 'Price terms are immutable; create a new price.')
  }
  return null
}
