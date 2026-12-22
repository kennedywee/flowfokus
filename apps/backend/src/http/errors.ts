import type { ErrorCode, Schemas } from '@flowfokus/api'
import { Schema } from 'effect'
import type { Context } from 'hono'
import type { ContentfulStatusCode } from 'hono/utils/http-status'

const ErrorDetailsSchema = Schema.Record(Schema.String, Schema.Array(Schema.String))

export class ApiError extends Schema.TaggedError<ApiError>()('ApiError', {
  status: Schema.Number,
  code: Schema.String,
  message: Schema.String,
  details: Schema.optional(ErrorDetailsSchema),
}) {}

export function apiError(
  status: ContentfulStatusCode,
  code: ErrorCode,
  message: string,
  details?: Record<string, string[]>,
): ApiError {
  return new ApiError(details ? { status, code, message, details } : { status, code, message })
}

export function jsonError(
  c: Context,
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

export function renderApiError(c: Context, error: ApiError): Response {
  const details = error.details
    ? Object.fromEntries(Object.entries(error.details).map(([k, v]) => [k, [...v]]))
    : undefined
  return jsonError(
    c,
    error.status as ContentfulStatusCode,
    error.code as ErrorCode,
    error.message,
    details,
  )
}
