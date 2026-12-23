import type { Permission, Schemas } from '@flowfokus/api'
import { DateTime, Effect, Exit, Schema } from 'effect'
import { type ApiError, apiError } from '../../../http/errors.ts'
import { dayInTimeZone } from '../../../http/time.ts'
import type { Directory, DirectoryError } from '../../../directory/client.ts'
import { isFeatureInEffect } from '../../../directory/features.ts'
import type { AppCode } from '../../../sandbox/service.ts'
import type { Database, DatabaseError } from '../../db/client.ts'
import { loadObjects } from '../objects/index.ts'
import { BLUEPRINTS } from './blueprints.ts'
import { requireWorkingCode, tryAction, tryScreen } from './code.ts'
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
  input_schema: object
  run(caller: ToolCaller, input: unknown): ToolResult
}

const REQUIRED: Permission = 'settings:manage'
const NoInput = Schema.Struct({})
// WHY: Effect describes an empty struct as "not null". Model providers only accept an object schema.
const objectSchema = (input: Schema.Top) => {
  const { schema } = Schema.toJsonSchemaDocument(input)
  return schema.type === 'object' ? schema : { type: 'object', properties: {}, additionalProperties: false }
}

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
    input_schema: objectSchema(tool.documented ?? tool.input),
    run: (caller, input) => {
      const decoded = decode(input)
      return Exit.isSuccess(decoded)
        ? tool.run(caller, decoded.value)
        : Effect.fail(apiError(422, 'validation_failed', `The input of ${tool.name} is invalid.`, shapeProblems(decoded.cause, 'input')))
    },
  }
}

// WHY: checkManifest names the path of each problem from the manifest down, so the tools hand it over unread.
const withManifest = <F extends Schema.Struct.Fields>(fields: F) => ({
  input: Schema.Struct({ ...fields, manifest: Schema.Unknown }),
  documented: Schema.Struct({ ...fields, manifest: ManifestSchema }),
})
const SamplePrice = Schema.Struct({
  id: Schema.String.check(Schema.isUUID()),
  product: Schema.String,
  variant: Schema.String,
  label: Schema.String,
  amount_minor: Schema.Int,
  currency: Schema.String,
  duration_days: Schema.NullOr(Schema.Int),
})
const todayOf = ({ nowIso, timezone }: ToolCaller) => dayInTimeZone(DateTime.makeUnsafe(nowIso), timezone)
const requireManifest = (manifest: unknown) => {
  const read = readManifest(manifest)
  return read.ok ? Effect.succeed(read.manifest) : apiError(422, 'validation_failed', 'The app would not work like this.', read.problems)
}

// WHY: An agent works on designs only. Names of staff and counts of entries stay in the gym.
const summaryOf = ({ id, name, icon, revision, live_version, has_draft, archived_at }: Schemas['AppSummary']) => ({
  app_id: id,
  name,
  icon,
  revision,
  live_version,
  has_draft,
  archived: archived_at !== null,
})
const designOf = ({ app, live, draft, changes, versions }: Schemas['AppDetail']) => ({
  ...summaryOf(app),
  live,
  draft,
  changes: changes.map(({ action, subject, name, parent }) => ({ action, subject, name, parent })),
  versions: versions.map(({ number, status, source, restored_from }) => ({ number, status, source, restored_from })),
})
const loadDesign = (organizationId: string, appId: string) => Effect.map(loadAppDetail(organizationId, appId), designOf)
const loadSaved = (organizationId: string, appId: string) =>
  Effect.map(loadDesign(organizationId, appId), ({ app_id, name, revision, changes }) => ({ app_id, name, revision, changes }))

const agent = ({ userId }: ToolCaller) => ({ userId, source: 'agent' as const })

const TOOLS: readonly AppTool[] = [
  defineTool({
    name: 'inspect_workspace',
    description: 'The metaobjects of the gym with their fields. Never returns entries.',
    input: NoInput,
    run: ({ organizationId }) =>
      loadObjects(organizationId).pipe(
        Effect.map((objects) =>
          objects.map(({ definition }) => ({
            type: definition.type,
            name: definition.name,
            app_id: definition.appId,
            fields: definition.fields,
            rules: definition.rules,
            actions: definition.actions,
            automations: definition.automations,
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
    run: ({ organizationId }) => Effect.map(loadApps(organizationId), (apps) => apps.map(summaryOf)),
  }),
  defineTool({
    name: 'get_app',
    description: 'One app: its live manifest, its draft, what the draft changes, and its versions.',
    input: Schema.Struct({ app_id: Schema.String }),
    run: ({ organizationId }, { app_id }) => loadDesign(organizationId, app_id),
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
      'Runs the code of one action on values you make up, without saving. Code is an ES module: export default { action_id(input) { return { set: { field_id: value } } } }. Input has entry, answers, today, and prices when the action reads them. Send prices you make up. Return { refuse: "reason" } to stop the action. It has no network, and 50 ms of CPU time.',
    ...withManifest({
      object_type: Schema.String,
      action: Schema.String,
      values: Schema.Record(Schema.String, Schema.Unknown),
      answers: Schema.Record(Schema.String, Schema.Unknown),
      prices: Schema.optionalKey(Schema.Array(SamplePrice).check(Schema.isMaxLength(50))),
    }),
    run: (caller, { manifest, ...sample }) =>
      Effect.flatMap(requireManifest(manifest), (app) => tryAction({ ...caller, today: todayOf(caller) }, app, sample)),
  }),
  defineTool({
    name: 'try_screen',
    description: `Draws one screen block with entries you make up, without saving. The function gets { entries, today }. An entry has id, name, values, names of linked records, and the ids of the actions it offers now. It returns a list of nodes:
{ kind: "text", text, tone? }
{ kind: "stats", items: [{ label, value }] }
{ kind: "grid", columns: 1-12, items: [tile or null for a gap] }
{ kind: "list", items: [tile] }
{ kind: "bars", items: [{ label, value, text? }] }
{ kind: "group", title, items: [any of the above] }
A tile is { title, text?, tone?, entry? }. entry is the id of the entry it opens, with its actions. A tone is neutral, good, warning, or critical, and needs a text.`,
    ...withManifest({
      object_type: Schema.String,
      draw: Schema.String,
      entries: Schema.Array(Schema.Record(Schema.String, Schema.Unknown)).check(Schema.isMaxLength(50)),
    }),
    run: (caller, { manifest, ...sample }) =>
      Effect.flatMap(requireManifest(manifest), (app) => tryScreen({ ...caller, today: todayOf(caller) }, app, sample)),
  }),
  defineTool({
    name: 'create_app_draft',
    description: 'Starts a new app as a draft. A person reviews it and makes it live.',
    ...withManifest({}),
    run: (caller, input) =>
      createApp(caller.organizationId, input, agent(caller), caller.nowIso).pipe(
        Effect.flatMap((id) => loadSaved(caller.organizationId, id)),
      ),
  }),
  defineTool({
    name: 'save_app_draft',
    description: 'Replaces the draft of an app. Send the revision you read. A person reviews the draft and makes it live.',
    ...withManifest({ app_id: Schema.String, revision: Schema.Int }),
    run: (caller, { app_id, ...input }) =>
      saveDraft(caller.organizationId, app_id, input, agent(caller), caller.nowIso).pipe(
        Effect.flatMap(() => loadSaved(caller.organizationId, app_id)),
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
  const inEffect = (yield* isFeatureInEffect(caller.organizationId, 'apps')) && (yield* isFeatureInEffect(caller.organizationId, 'assistant'))
  if (!tool || !inEffect) return yield* apiError(404, 'not_found', 'The record was not found.')
  return yield* tool.run(caller, input)
})
