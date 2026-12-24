import { changeText, type Schemas } from '@flowfokus/api'
import { Effect, Schema } from 'effect'
import { type AppTool, defineTool, NoInput, type ToolCaller } from './define-tool.ts'
import { ChangesSchema, type Risk } from './shape-changes.ts'
import { changeShape, loadShape, previewChange, previewStart, startNewShape } from './shape.ts'

type Fact = Schemas['AssistantChange']['facts'][number]

export interface ShapeAnswer {
  title: string
  facts: Fact[]
  revision: number | null
  version: number | null
  request: { method: string; path: string; body: Record<string, unknown> } | null
  pages?: Schemas['AssistantPreviewPage'][]
}

export const SHAPE_WRITES: ReadonlySet<string> = new Set(['start_shape', 'change_shape'])

const agent = ({ userId }: ToolCaller) => ({ userId, source: 'agent' as const })
const fact = (label: string, value: string): Fact => ({ label, value, before: null })

const listRiskFacts = (risks: readonly Risk[]) => risks.map(({ label, value }) => fact(label, value))

const factsOf = ({ changes, risks, entries }: Effect.Success<ReturnType<typeof previewChange>>): Fact[] => [
  ...(changes.length > 0 ? [fact('Changes', changes.map(changeText).join('\n'))] : []),
  ...(entries.length > 0 ? [fact('Adds', entries.join('\n'))] : []),
  ...listRiskFacts(risks),
]

// WHY: The model sends only a part of the manifest, and the refusal names each problem, so the long schema is not repeated here.
const documented = Schema.Struct({ changes: ChangesSchema })

export const SHAPE_TOOLS: readonly AppTool[] = [
  defineTool({
    name: 'get_shape',
    description: 'The shape of the software of this business: its sidebar, names, pages, lists, fields, sections, checks, and code. Read it before you change it.',
    input: NoInput,
    run: ({ organizationId }) => Effect.map(loadShape(organizationId), ({ manifest, revision }) => ({ started: revision !== null, manifest: { ...manifest, ...(manifest.views ? { views: manifest.views.map(({ id }) => ({ id, source: 'Read it with read_view.' })) } : {}) } })),
  }),
  defineTool({
    name: 'start_shape',
    description:
      'Turns the software into the one for a kind of business, by the key of a blueprint. Use it when the person says what they run and the business has no shape yet. It replaces the whole shape. It is live at once when the business has no records yet. Otherwise the person confirms it.',
    input: Schema.Struct({ blueprint: Schema.String }),
    run: (caller, { blueprint }) =>
      Effect.gen(function* () {
        const { organizationId, nowIso } = caller
        const { revision, isNew, name, pages, ...preview } = yield* previewStart(organizationId, blueprint)
        const body = { revision, blueprint }
        const answer = { title: `Set up as ${name}`, facts: [fact('Pages', pages.join('\n')), ...listRiskFacts(preview.risks)] }
        if (!isNew) return { ...answer, revision: null, version: null, request: { method: 'POST', path: '/staff/shape/start', body } } satisfies ShapeAnswer
        yield* startNewShape(organizationId, body, agent(caller), nowIso)
        const { revision: made, version } = yield* loadShape(organizationId)
        return { ...answer, revision: made, version, request: null } satisfies ShapeAnswer
      }),
  }),
  defineTool({
    name: 'change_shape',
    description: `Changes the shape. Send only the parts that change, written as in check_manifest: name, look, objects, pages, record_fields, member_panels, program_panels, sale_panels, site_pages, decisions, sidebar, record_pages, code, views, and remove.
An object, a page, a section, a public page, or a decision replaces the one with the same key, so send all of that one, and none of the others.
record_fields works by field: to add one, send only the new field, such as { "member": [{ "id": "belt", "label": "Belt", "kind": "text", "required": false, "options": [] }] }. The fields you leave out stay.
sidebar and code replace all of it. A view replaces the one with the same id, so send only the views that change, each with its whole source.
site_pages are the pages that everyone can open on the public site.
remove takes away objects, pages, site_pages, decisions, record_fields, and panels, such as { "panels": [{ "record": "member", "object_type": "$bookings", "reference_field": "member" }] }.
A new page goes into the sidebar by itself. entries adds the first entries of an object that is new in this change, such as { "object_type": "buggy", "values": { "number": "1" } }.
look has accent (ink, blue, green, orange, rose, violet) and navigation (side, or top for large tabs without a sidebar).
Names, fields, pages, lists, and layout are live at once, and the person can undo them. When a change can refuse a booking or a sale, records a sale, runs code or an automation, has a new or changed view, or shows something on the public site, the person confirms it first.`,
    input: Schema.Struct({ changes: Schema.Unknown }),
    documented,
    run: (caller, { changes }) =>
      Effect.gen(function* () {
        const { organizationId, nowIso } = caller
        const preview = yield* previewChange(organizationId, changes)
        const body = { revision: preview.revision, changes: changes as Record<string, unknown> }
        const answer = { title: 'Change the software', facts: factsOf(preview) }
        if (preview.risks.length > 0) return { ...answer, revision: null, version: null, request: { method: 'PATCH', path: '/staff/shape', body }, pages: preview.pages } satisfies ShapeAnswer
        yield* changeShape(organizationId, body, agent(caller), nowIso)
        const { revision: made, version } = yield* loadShape(organizationId)
        return { ...answer, revision: made, version, request: null } satisfies ShapeAnswer
      }),
  }),
]
