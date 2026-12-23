import type { Permission, Schemas } from '@flowfokus/api'
import { DateTime, Effect, Exit, Schema } from 'effect'
import type { Directory, DirectoryError } from '../../../directory/client.ts'
import { isFeatureInEffect } from '../../../directory/features.ts'
import { type ApiError, apiError } from '../../../http/errors.ts'
import { dayInTimeZone } from '../../../http/time.ts'
import type { AppCode } from '../../../sandbox/service.ts'
import type { Database, DatabaseError } from '../../db/client.ts'
import { shapeProblems } from './manifest.ts'

export interface ToolCaller {
  organizationId: string
  userId: string
  permissions: readonly Permission[]
  nowIso: string
  timezone: string
}

type ToolResult = Effect.Effect<unknown, ApiError | DatabaseError | DirectoryError, Database | Directory | AppCode>

export interface ToolNeeds {
  permission?: Permission
  feature?: Schemas['FeatureKey']
}

export interface AppTool {
  name: string
  description: string
  input_schema: object
  needs?: ToolNeeds
  run(caller: ToolCaller, input: unknown): ToolResult
}

export const NoInput = Schema.Struct({})
// WHY: Effect describes an empty struct as "not null". Model providers only accept an object schema.
export const objectSchema = (input: Schema.Top) => {
  const { schema } = Schema.toJsonSchemaDocument(input)
  return schema.type === 'object' ? schema : { type: 'object', properties: {}, additionalProperties: false }
}

export function defineTool<S extends Schema.Decoder<object>>(tool: {
  name: string
  description: string
  input: S
  documented?: Schema.Top
  needs?: ToolNeeds
  run(caller: ToolCaller, input: S['Type']): ToolResult
}): AppTool {
  const decode = Schema.decodeUnknownExit(tool.input, { errors: 'all', onExcessProperty: 'error' })
  return {
    name: tool.name,
    description: tool.description,
    input_schema: objectSchema(tool.documented ?? tool.input),
    needs: tool.needs,
    run: (caller, input) => {
      const decoded = decode(input)
      return Exit.isSuccess(decoded)
        ? tool.run(caller, decoded.value)
        : Effect.fail(apiError(422, 'validation_failed', `The input of ${tool.name} is invalid.`, shapeProblems(decoded.cause, 'input')))
    },
  }
}

export const requireNeeds = Effect.fnUntraced(function* (caller: ToolCaller, { permission, feature }: ToolNeeds = {}) {
  if (permission && !caller.permissions.includes(permission)) {
    return yield* apiError(403, 'forbidden', `This action needs the ${permission} permission.`)
  }
  if (feature && !(yield* isFeatureInEffect(caller.organizationId, feature))) {
    return yield* apiError(404, 'not_found', `The business does not use ${feature}.`)
  }
})

export const todayOf = ({ nowIso, timezone }: ToolCaller) => dayInTimeZone(DateTime.makeUnsafe(nowIso), timezone)
