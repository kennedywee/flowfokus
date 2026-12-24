import type { Schemas } from '@flowfokus/api'
import { Cause, Exit, Option, Schema, SchemaIssue } from 'effect'
import { AppField, checkFields } from './app-field.ts'
import { isSiteField } from './fields.ts'
import { RECORD_KINDS, RECORD_TYPES } from '../records/fields.ts'
import { checkDecisions, checkRecordFields, Decisions, Look, RecordFields, RecordPages, Sidebar, checkRecordPages, checkSidebar } from './business.ts'
import { AppAction, AppAutomation, AppRequest, AppRule, checkLogic, checkRequest, checkUpdates } from './logic.ts'
import { AppReads, checkReads } from './reads.ts'
import { listPanels } from './panels.ts'
import { checkViews, usesReads } from './view-checks.ts'
import { add, AppFilter, checkFilter, type Fields, findRepeats, key, list, type Problems, text } from './parts.ts'

const MAX_MANIFEST_BYTES = 256 * 1024
const MAX_CODE = 32 * 1024

type Manifest = Schemas['AppManifest']
type Read = { ok: true; manifest: Manifest } | { ok: false; problems: Problems }

const AppObject = Schema.Struct({
  type: key,
  name: text(100),
  fields: list(AppField, 1, 20),
  rules: Schema.optionalKey(list(AppRule, 0, 10)),
  actions: Schema.optionalKey(list(AppAction, 0, 10)),
  automations: Schema.optionalKey(list(AppAutomation, 0, 10)),
})

const shownType = Schema.Union([key, Schema.Literals(RECORD_TYPES)])

const AppBlock = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal('metric'),
    title: text(100),
    object_type: shownType,
    filter: Schema.optionalKey(AppFilter),
  }),
  Schema.Struct({
    kind: Schema.Literal('table'),
    title: text(100),
    object_type: shownType,
    columns: list(key, 1, 6),
    filter: Schema.optionalKey(AppFilter),
  }),
  Schema.Struct({
    kind: Schema.Literal('screen'),
    title: text(100),
    object_type: shownType,
    filter: Schema.optionalKey(AppFilter),
    reads: Schema.optionalKey(AppReads),
    draw: key,
  }),
  Schema.Struct({
    kind: Schema.Literal('view'),
    title: text(100),
    object_type: shownType,
    filter: Schema.optionalKey(AppFilter),
    reads: Schema.optionalKey(AppReads),
    view: key,
  }),
])

const AppPanels = list(
  Schema.Struct({
    title: text(100),
    object_type: shownType,
    reference_field: key,
    columns: list(key, 1, 4),
    view: Schema.optionalKey(key),
    reads: Schema.optionalKey(AppReads),
  }),
  0,
  5,
)


const AppSitePage = Schema.Struct({
  slug: key,
  title: text(100),
  object_type: key,
  columns: list(key, 0, 6),
  filter: Schema.optionalKey(AppFilter),
  view: Schema.optionalKey(key),
  own_entries: Schema.optionalKey(
    Schema.Struct({
      member_field: key,
      columns: list(key, 1, 6),
      actions: Schema.optionalKey(list(key, 0, 10)),
      request: Schema.optionalKey(AppRequest),
    }),
  ),
})

export const ManifestSchema = Schema.Struct({
  schema_version: Schema.Literal(1),
  name: text(60),
  icon: Schema.Literals(['item', 'activity', 'schedule', 'location', 'people', 'products', 'time']),
  objects: list(AppObject, 0, 10),
  pages: list(Schema.Struct({ slug: key, title: text(100), blocks: list(AppBlock, 1, 12) }), 0, 10),
  member_panels: AppPanels,
  program_panels: Schema.optionalKey(AppPanels),
  sale_panels: Schema.optionalKey(AppPanels),
  site_pages: Schema.optionalKey(list(AppSitePage, 0, 5)),
  record_fields: Schema.optionalKey(RecordFields),
  decisions: Schema.optionalKey(Decisions),
  sidebar: Schema.optionalKey(Sidebar),
  record_pages: Schema.optionalKey(RecordPages),
  look: Schema.optionalKey(Look),
  code: Schema.optionalKey(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(MAX_CODE))),
  views: Schema.optionalKey(list(Schema.Struct({ id: key, source: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(MAX_CODE)) }), 0, 10)),
})

const decode = Schema.decodeUnknownExit(ManifestSchema, { errors: 'all', onExcessProperty: 'error' })
const formatIssue = SchemaIssue.makeFormatterStandardSchemaV1()

export function shapeProblems(cause: Cause.Cause<Schema.SchemaError>, root = 'manifest'): Problems {
  const problems: Problems = {}
  const error = Option.getOrThrow(Cause.findErrorOption(cause))
  for (const { path, message } of formatIssue(error.issue).issues) {
    add(problems, (path ?? []).map(String).join('.') || root, message)
  }
  return problems
}

function checkObjects({ objects }: Manifest, problems: Problems): void {
  for (const index of findRepeats(objects.map(({ type }) => type))) add(problems, `objects.${index}.type`, 'is used twice')
  for (const [o, object] of objects.entries()) {
    const { fields } = object
    const path = `objects.${o}.fields`
    checkLogic(object, `objects.${o}`, problems)
    if (!fields.some(({ kind }) => kind === 'text')) add(problems, path, 'needs a short text field to name each entry')
    checkFields(fields, path, problems)
  }
}

function checkColumns(fields: Fields, columns: readonly string[], path: string, problems: Problems): void {
  for (const [index, column] of columns.entries()) {
    if (!fields.some(({ id }) => id === column)) add(problems, `${path}.${index}`, 'is not a field of the object')
  }
  for (const index of findRepeats(columns)) add(problems, `${path}.${index}`, 'is used twice')
}

function checkUses(manifest: Manifest, problems: Problems): void {
  const { objects, pages } = manifest
  const fieldsOf = new Map(objects.map(({ type, fields }) => [type, fields]))
  const builtIn = new Map(
    RECORD_KINDS.map(({ type, record, fields }) => {
      const own = record === 'session' || record === 'booking' ? [] : (manifest.record_fields?.[record] ?? [])
      return [type, [...fields, ...own]]
    }),
  )
  for (const index of findRepeats(pages.map(({ slug }) => slug))) add(problems, `pages.${index}.slug`, 'is used twice')

  for (const [p, page] of pages.entries()) {
    for (const [b, block] of page.blocks.entries()) {
      const path = `pages.${p}.blocks.${b}`
      const fields = fieldsOf.get(block.object_type) ?? builtIn.get(block.object_type)
      if (!fields) {
        add(problems, `${path}.object_type`, 'is not an object of this app')
        continue
      }
      if (block.kind === 'table') checkColumns(fields, block.columns, `${path}.columns`, problems)
      if (block.filter) checkFilter(fields, block.filter, `${path}.filter`, problems)
      if (usesReads(block)) checkReads(objects, block.reads ?? [], `${path}.reads`, problems)
    }
  }

  for (const { target, part, index, panel } of listPanels(manifest)) {
    const path = `${part}.${index}`
    const fields = fieldsOf.get(panel.object_type) ?? builtIn.get(panel.object_type)
    if (!fields) {
      add(problems, `${path}.object_type`, 'is not an object of this app')
      continue
    }
    if (fields.find(({ id }) => id === panel.reference_field)?.reference_target !== target) {
      add(problems, `${path}.reference_field`, `is not a field that points at a ${target}`)
    }
    checkColumns(fields, panel.columns, `${path}.columns`, problems)
    if (panel.reads && !panel.view) add(problems, `${path}.reads`, 'needs a view')
    checkReads(objects, panel.reads ?? [], `${path}.reads`, problems)
  }
}

// WHY: Everyone reads a public column, so a member must not be able to write free text into one.
function listOpenText({ type, fields }: Schemas['AppObject'], pages: readonly Schemas['AppSitePage'][]): ReadonlySet<string> {
  const shown = new Set(pages.flatMap(({ object_type, columns }) => (object_type === type ? columns : [])))
  return new Set(fields.flatMap(({ id, kind }) => ((kind === 'text' || kind === 'long_text') && shown.has(id) ? [id] : [])))
}

function findAskProblem(object: Schemas['AppObject'], pages: readonly Schemas['AppSitePage'][], asks: readonly string[]): string | null {
  const asked = object.fields.filter(({ id }) => asks.includes(id))
  const open = listOpenText(object, pages)
  if (asked.some(({ kind }) => kind === 'reference')) return 'asks for a record, which a member cannot choose'
  return asked.some(({ id }) => open.has(id)) ? 'asks for text that everyone can see on a public page' : null
}

function checkMemberActions(
  { object, pages, ids }: { object: Schemas['AppObject']; pages: readonly Schemas['AppSitePage'][]; ids: readonly string[] },
  path: string,
  problems: Problems,
): void {
  for (const index of findRepeats(ids)) add(problems, `${path}.${index}`, 'is used twice')
  for (const [index, id] of ids.entries()) {
    const action = object.actions?.find((candidate) => candidate.id === id)
    if (!action) add(problems, `${path}.${index}`, 'is not an action of this object')
    else if (action.sale) add(problems, `${path}.${index}`, 'makes a sale, which only staff can do')
    else if (action.code) add(problems, `${path}.${index}`, 'runs code, which only staff can do')
    else if (action.updates?.length) add(problems, `${path}.${index}`, 'updates another record, which only staff can do')
    else {
      const problem = findAskProblem(object, pages, action.asks)
      if (problem) add(problems, `${path}.${index}`, problem)
    }
  }
}

function checkSitePages({ objects, site_pages: pages = [] }: Manifest, problems: Problems): void {
  for (const index of findRepeats(pages.map(({ slug }) => slug))) add(problems, `site_pages.${index}.slug`, 'is used twice')
  for (const [p, page] of pages.entries()) {
    const path = `site_pages.${p}`
    const object = objects.find(({ type }) => type === page.object_type)
    const fields = object?.fields
    if (!object || !fields) {
      add(problems, `${path}.object_type`, 'is not an object of this app')
      continue
    }
    const checkPublic = (columns: readonly string[], place: string) => {
      checkColumns(fields, columns, place, problems)
      for (const [index, column] of columns.entries()) {
        const field = fields.find(({ id }) => id === column)
        if (field && !isSiteField(field)) add(problems, `${place}.${index}`, `cannot show a ${field.reference_target} on the public site`)
      }
    }
    checkPublic(page.columns, `${path}.columns`)
    if (page.filter) checkFilter(fields, page.filter, `${path}.filter`, problems)
    if (!page.own_entries) {
      if (page.columns.length === 0) add(problems, `${path}.columns`, 'needs at least one column, or a part for members')
      continue
    }
    const { member_field, columns, request } = page.own_entries
    if (fields.find(({ id }) => id === member_field)?.reference_target !== 'member') {
      add(problems, `${path}.own_entries.member_field`, 'is not a field that points at a member')
    }
    checkPublic(columns, `${path}.own_entries.columns`)
    checkMemberActions({ object, pages, ids: page.own_entries.actions ?? [] }, `${path}.own_entries.actions`, problems)
    if (!request) continue
    checkRequest(object, { ...request, member_field }, `${path}.own_entries.request`, problems)
    const problem = findAskProblem(object, pages, request.asks)
    if (problem) add(problems, `${path}.own_entries.request.asks`, problem)
  }
}

const listCodeUses = ({ objects, pages }: Manifest) => ({
  uses: objects.flatMap(({ actions = [] }, o) =>
    actions.flatMap(({ id, code: used }, a) => (used ? [{ id, path: `objects.${o}.actions.${a}` }] : [])),
  ),
  screens: pages.flatMap(({ blocks }, p) =>
    blocks.flatMap((block, b) => (block.kind === 'screen' ? [{ draw: block.draw, path: `pages.${p}.blocks.${b}.draw` }] : [])),
  ),
})

export function needsCode(manifest: Manifest): boolean {
  const { uses, screens } = listCodeUses(manifest)
  return uses.length + screens.length + (manifest.decisions ?? []).length > 0
}

function checkCode(manifest: Manifest, problems: Problems): void {
  const { objects, decisions = [], code } = manifest
  const { uses, screens } = listCodeUses(manifest)
  if (code === undefined) {
    for (const { path } of uses) add(problems, `${path}.code`, 'needs the code of the app')
    for (const { path } of screens) add(problems, path, 'needs the code of the app')
    for (const index of decisions.keys()) add(problems, `decisions.${index}`, 'needs the code of the app')
  } else if (!needsCode(manifest)) {
    add(problems, 'code', 'is not used by an action, a screen, or a decision')
  }
  const actionIds = new Set(objects.flatMap(({ actions = [] }) => actions.map(({ id }) => id)))
  const drawn = new Set(screens.map(({ draw }) => draw))
  for (const [index, { id }] of decisions.entries()) {
    if (actionIds.has(id) || drawn.has(id)) add(problems, `decisions.${index}.id`, 'is the name of another function')
  }
  for (const { draw, path } of screens) {
    if (actionIds.has(draw)) add(problems, path, 'is the id of an action')
  }
  for (const index of findRepeats(uses.map(({ id }) => id))) {
    add(problems, `${uses[index]?.path}.id`, 'is the name of another action with code')
  }
}

const isEmpty = ({ objects, pages, record_fields: added = {}, decisions = [], sidebar, ...rest }: Manifest) =>
  objects.length + pages.length + decisions.length + listPanels({ objects, pages, ...rest }).length + Object.values(added).flat().length === 0 && !sidebar

export function readManifest(raw: unknown): Read {
  const decoded = decode(raw)
  if (Exit.isFailure(decoded)) return { ok: false, problems: shapeProblems(decoded.cause) }
  const manifest = decoded.value
  const problems: Problems = {}
  if (new TextEncoder().encode(JSON.stringify(manifest)).length > MAX_MANIFEST_BYTES) {
    add(problems, 'manifest', 'is too large')
  }
  if (isEmpty(manifest)) add(problems, 'manifest', 'has nothing in it')
  checkObjects(manifest, problems)
  checkUses(manifest, problems)
  checkSitePages(manifest, problems)
  checkRecordFields(manifest, problems)
  checkUpdates(manifest, problems)
  checkDecisions(manifest, problems)
  checkSidebar(manifest, problems)
  checkRecordPages(manifest, problems)
  checkCode(manifest, problems)
  checkViews(manifest, problems)
  return Object.keys(problems).length > 0 ? { ok: false, problems } : { ok: true, manifest }
}
