import type { Permission } from '@flowfokus/api'
import { DateTime, Effect, Exit, Schema } from 'effect'
import { type ApiError, apiError } from '../../../http/errors.ts'
import { dayInTimeZone } from '../../../http/time.ts'
import type { Directory, DirectoryError } from '../../../directory/client.ts'
import { isFeatureInEffect } from '../../../directory/features.ts'
import type { AppCode } from '../../../sandbox/service.ts'
import type { Database, DatabaseError } from '../../db/client.ts'
import { loadObjects } from '../objects/index.ts'
import { BLUEPRINTS } from './blueprints.ts'
import { requireWorkingCode, tryAction } from './code.ts'
import { checkManifest } from './check.ts'
import { loadAppDetail, loadApps } from './detail.ts'
import { createApp, saveDraft } from './draft.ts'
import { ManifestSchema, readManifest, shapeProblems } from './manifest.ts'
import { requireApp } from './store.ts'

export interface ToolCaller {
  organizationId: string
  userId: string
  permissions: readonly Permission[]
  nowIso: string
  timezone: string
}

type ToolResult = Effect.Effect<unknown, ApiError | DatabaseError | DirectoryError, Database | Directory | AppCode>

interface AppTool {
  name: string
  description: string
  input_schema: unknown
  run(caller: ToolCaller, input: unknown): ToolResult
}

const REQUIRED: Permission = 'settings:manage'

function defineTool<S extends Schema.Decoder<object>>(tool: {
  name: string
  description: string
  input: S
  documented?: Schema.Top
  run(caller: ToolCaller, input: S['Type']): ToolResult
}): AppTool {
  const decode = Schema.decodeUnknownExit(tool.input, { errors: 'all', onExcessProperty: 'error' })
  return {
    name: tool.name,
    description: tool.description,
    input_schema: Schema.toJsonSchemaDocument(tool.documented ?? tool.input).schema,
    run: (caller, input) => {
      const decoded = decode(input)
      return Exit.isSuccess(decoded)
        ? tool.run(caller, decoded.value)
        : Effect.fail(apiError(422, 'validation_failed', `The input of ${tool.name} is invalid.`, shapeProblems(decoded.cause, 'input')))
    },
  }
}

const NoInput = Schema.Struct({})
// WHY: checkManifest names the path of each problem from the manifest down, so the tools hand it over unread.
const withManifest = <F extends Schema.Struct.Fields>(fields: F) => ({
  input: Schema.Struct({ ...fields, manifest: Schema.Unknown }),
  documented: Schema.Struct({ ...fields, manifest: ManifestSchema }),
})
const agent = ({ userId }: ToolCaller) => ({ userId, source: 'agent' as const })

const TOOLS: readonly AppTool[] = [
  defineTool({
    name: 'inspect_workspace',
    description: 'The metaobjects of the gym with their fields and entry counts. Never returns entries.',
    input: NoInput,
    run: ({ organizationId }) =>
      loadObjects(organizationId).pipe(
        Effect.map((objects) =>
          objects.map(({ definition, entries }) => ({
            type: definition.type,
            name: definition.name,
            app_id: definition.appId,
            fields: definition.fields,
            rules: definition.rules,
            actions: definition.actions,
            automations: definition.automations,
            entry_count: entries,
          })),
        ),
      ),
  }),
  defineTool({
    name: 'list_blueprints',
    description: 'Ready-made app manifests. Read one before writing a manifest.',
    input: NoInput,
    run: () => Effect.succeed(BLUEPRINTS),
  }),
  defineTool({
    name: 'list_apps',
    description: 'The apps of the gym.',
    input: NoInput,
    run: ({ organizationId }) => loadApps(organizationId),
  }),
  defineTool({
    name: 'get_app',
    description: 'One app: its live manifest, its draft, what the draft changes, and its versions.',
    input: Schema.Struct({ app_id: Schema.String }),
    run: ({ organizationId }, { app_id }) => loadAppDetail(organizationId, app_id),
  }),
  defineTool({
    name: 'check_manifest',
    description: 'Says whether a manifest would work in this gym, without saving it. Send app_id for an app that exists.',
    ...withManifest({ app_id: Schema.optionalKey(Schema.String) }),
    run: ({ organizationId }, { app_id, manifest }) =>
      Effect.gen(function* () {
        const current = app_id === undefined ? null : yield* requireApp(organizationId, app_id)
        yield* checkManifest(organizationId, manifest, current && { appId: current.app.id, versions: current.versions })
        yield* requireWorkingCode(organizationId, manifest)
        return { ok: true }
      }),
  }),
  defineTool({
    name: 'try_action',
    description:
      'Runs the code of one action on values you make up, without saving. Code is an ES module: export default { action_id(input) { return { set: { field_id: value } } } }. Input has entry, answers, today, and prices when the action reads them. Return { refuse: "reason" } to stop the action. It has no network, and 50 ms of CPU time.',
    ...withManifest({
      object_type: Schema.String,
      action: Schema.String,
      values: Schema.Record(Schema.String, Schema.Unknown),
      answers: Schema.Record(Schema.String, Schema.Unknown),
    }),
    run: (caller, { manifest, ...sample }) =>
      Effect.gen(function* () {
        const read = readManifest(manifest)
        if (!read.ok) return yield* apiError(422, 'validation_failed', 'The app would not work like this.', read.problems)
        return yield* tryAction({ ...caller, today: dayInTimeZone(DateTime.makeUnsafe(caller.nowIso), caller.timezone) }, read.manifest, sample)
      }),
  }),
  defineTool({
    name: 'create_app_draft',
    description: 'Starts a new app as a draft. A person reviews it and makes it live.',
    ...withManifest({}),
    run: (caller, input) =>
      createApp(caller.organizationId, input, agent(caller), caller.nowIso).pipe(
        Effect.flatMap((id) => loadAppDetail(caller.organizationId, id)),
      ),
  }),
  defineTool({
    name: 'save_app_draft',
    description: 'Replaces the draft of an app. Send the revision you read. A person reviews the draft and makes it live.',
    ...withManifest({ app_id: Schema.String, revision: Schema.Int }),
    run: (caller, { app_id, ...input }) =>
      saveDraft(caller.organizationId, app_id, input, agent(caller), caller.nowIso).pipe(
        Effect.flatMap(() => loadAppDetail(caller.organizationId, app_id)),
      ),
  }),
]

export const listAppTools = (permissions: readonly Permission[]) =>
  permissions.includes(REQUIRED)
    ? TOOLS.map(({ name, description, input_schema }) => ({ name, description, input_schema }))
    : []

export const runAppTool = Effect.fn('Apps.runAppTool')(function* (caller: ToolCaller, name: string, input: unknown) {
  if (!caller.permissions.includes(REQUIRED)) {
    return yield* apiError(403, 'forbidden', `This action needs the ${REQUIRED} permission.`)
  }
  const tool = TOOLS.find((candidate) => candidate.name === name)
  if (!tool || !(yield* isFeatureInEffect(caller.organizationId, 'apps'))) return yield* apiError(404, 'not_found', 'The record was not found.')
  return yield* tool.run(caller, input)
})
