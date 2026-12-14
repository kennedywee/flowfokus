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
