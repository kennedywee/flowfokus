import type { Permission, Schemas } from '@flowfokus/api'
import { Effect, Schema } from 'effect'
import { apiError } from '../../../http/errors.ts'
import { loadLiveAutomations, loadObjects } from '../objects/index.ts'
import { BLUEPRINTS } from './blueprints.ts'
import { requireWorkingCode, tryAction, tryDecision, tryScreen } from './code.ts'
import { checkManifest } from './check.ts'
import { loadAppDetail, loadApps } from './detail.ts'
import { type AppTool, defineTool, NoInput, requireNeeds, todayOf, type ToolCaller } from './define-tool.ts'
import { createApp, saveDraft } from './draft.ts'
import { ManifestSchema, readManifest } from './manifest.ts'
import { PAGE_TOOLS } from './page-tools.ts'
import { SHAPE_TOOLS } from './shape-tools.ts'
import { requireApp } from './store.ts'
import { VIEW_TOOLS } from './view-tools.ts'

const REQUIRED: Permission = 'settings:manage'

// WHY: The whole schema is long, and every question to the model pays for it again. Only check_manifest repeats it.
const ManifestObject = Schema.Record(Schema.String, Schema.Unknown).annotate({ description: 'The whole manifest. check_manifest describes its parts.' })

// WHY: checkManifest names the path of each problem from the manifest down, so the tools hand it over unread.
const withManifest = <F extends Schema.Struct.Fields>(fields: F) => ({
  input: Schema.Struct({ ...fields, manifest: Schema.Unknown }),
  documented: Schema.Struct({ ...fields, manifest: ManifestObject }),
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
const SampleDate = Schema.String.check(Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/))
const SampleValues = Schema.Record(Schema.String, Schema.Unknown)
const SampleEntries = Schema.Array(SampleValues).check(Schema.isMaxLength(50))
const requireManifest = (manifest: unknown) => {
  const read = readManifest(manifest)
  return read.ok ? Effect.succeed(read.manifest) : apiError(422, 'validation_failed', 'The app would not work like this.', read.problems)
}

// WHY: An agent works on designs only. Names of staff and counts of entries stay in the business.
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
  ...PAGE_TOOLS,
  ...SHAPE_TOOLS,
  ...VIEW_TOOLS,
  defineTool({
    name: 'inspect_workspace',
    description: 'The metaobjects of the business with their fields. Never returns entries.',
    input: NoInput,
    run: ({ organizationId }) =>
      Effect.all([loadObjects(organizationId), loadLiveAutomations(organizationId)]).pipe(
        Effect.map(([objects, live]) =>
          objects.map(({ definition }) => ({
            type: definition.type,
            name: definition.name,
            app_id: definition.appId,
            fields: definition.fields,
            rules: definition.rules,
            actions: definition.actions,
            automations: (live.get(definition.id) ?? []).map(({ automation }) => automation),
          })),
        ),
      ),
  }),
  defineTool({
    name: 'list_blueprints',
    description: 'Ready-made apps and setups for kinds of businesses, by key. Read the closest one with get_blueprint before you write a manifest.',
    input: NoInput,
    run: () => Effect.succeed(BLUEPRINTS.map(({ key, description, manifest }) => ({ key, name: manifest.name, description }))),
  }),
  defineTool({
    name: 'get_blueprint',
    description: 'The whole manifest of one ready-made app.',
    input: Schema.Struct({ key: Schema.String }),
    run: (_caller, { key }) => {
      const found = BLUEPRINTS.find((blueprint) => blueprint.key === key)
      return found ? Effect.succeed(found) : apiError(404, 'not_found', 'The record was not found.')
    },
  }),
  defineTool({
    name: 'list_apps',
    description: 'The apps of the business.',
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
    description: 'Says whether a manifest would work in this business, without saving it. Send app_id for an app that exists.',
    ...withManifest({ app_id: Schema.optionalKey(Schema.String) }),
    documented: Schema.Struct({ app_id: Schema.optionalKey(Schema.String), manifest: ManifestSchema }),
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
      'Runs the code of one action on values you make up, without saving. Code is an ES module: export default { action_id(input) { return { set: { field_id: value } } } }. Input has entry, answers, today, and prices or members when the action reads them. members[field_id] is { id, name, values }. Send prices and members you make up. Return { refuse: "reason" } to stop the action. It has no network, and 50 ms of CPU time.',
    ...withManifest({
      object_type: Schema.String,
      action: Schema.String,
      values: Schema.Record(Schema.String, Schema.Unknown),
      answers: Schema.Record(Schema.String, Schema.Unknown),
      prices: Schema.optionalKey(Schema.Array(SamplePrice).check(Schema.isMaxLength(50))),
      members: Schema.optionalKey(Schema.Record(Schema.String, Schema.Unknown)),
    }),
    run: (caller, { manifest, ...sample }) =>
      Effect.flatMap(requireManifest(manifest), (app) => tryAction({ ...caller, today: todayOf(caller) }, app, sample)),
  }),
  defineTool({
    name: 'try_screen',
    description: `Draws one screen block with entries you make up, without saving. The function gets { entries, records, today }. records[as] has the entries of each item in reads. Send them in records by the same name. An entry has id, name, values, names of linked records, and the ids of the actions it offers now. It returns a list of nodes:
{ kind: "text", text, tone? }
{ kind: "stats", items: [{ label, value }] }
{ kind: "grid", columns: 1-12, items: [tile or null for a gap] }
{ kind: "list", items: [tile] }
{ kind: "bars", items: [{ label, value, text? }] }
{ kind: "timeline", from: "09:00", to: "18:00", columns: [{ title, items: [tile with start and end] }] }
{ kind: "group", title, items: [any of the above] }
A tile is { title, text?, tone?, entry? }. entry is the id of the entry it opens, with its actions. A tone is neutral, good, warning, or critical, and needs a text. Use a timeline for a day by room or by person. Its times are HH:MM. An end is later than its start, and 24:00 is the latest.`,
    ...withManifest({
      object_type: Schema.String,
      draw: Schema.String,
      entries: SampleEntries,
      records: Schema.optionalKey(Schema.Record(Schema.String, SampleEntries)),
    }),
    run: (caller, { manifest, ...sample }) =>
      Effect.flatMap(requireManifest(manifest), (app) => tryScreen({ ...caller, today: todayOf(caller) }, app, sample)),
  }),
  defineTool({
    name: 'try_decision',
    description:
      'Asks the code of one decision about values you make up, without saving. Send member and program as their values, such as { "name": "Hot stone massage", "level": "Advanced" }. The function gets { member, program, session, price, today, records }. There, member and program are { id, name, values }, with the built-in fields and the record_fields of the app. session is { date, time, weekday }, where weekday 0 is Sunday. A booking has a program and a session. A sale has a price. It returns { allow: true } or { refuse: "reason" }.',
    ...withManifest({
      decision: Schema.String,
      member: SampleValues,
      program: Schema.optionalKey(SampleValues),
      session: Schema.optionalKey(Schema.Struct({ date: SampleDate, time: Schema.String })),
      price: Schema.optionalKey(SamplePrice),
      records: Schema.optionalKey(Schema.Record(Schema.String, SampleEntries)),
    }),
    run: (caller, { manifest, ...sample }) =>
      Effect.flatMap(requireManifest(manifest), (app) => tryDecision({ ...caller, today: todayOf(caller) }, app, sample)),
  }),
  defineTool({
    name: 'create_app_draft',
    description:
      'Starts a new app as a draft, from a whole manifest or from the key of a blueprint. To change a blueprint, start from its key, then save the changed draft. A person reviews it and makes it live.',
    input: Schema.Union([Schema.Struct({ blueprint: Schema.String }), Schema.Struct({ manifest: Schema.Unknown })]),
    documented: Schema.Struct({ blueprint: Schema.optionalKey(Schema.String), manifest: Schema.optionalKey(ManifestObject) }),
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
  if (!tool) return yield* apiError(404, 'not_found', 'The record was not found.')
  yield* requireNeeds(caller, tool.needs)
  return yield* tool.run(caller, input)
})
