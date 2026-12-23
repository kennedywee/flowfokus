import type { Schemas } from '@flowfokus/api'
import { Cause, Exit, Option, Schema, SchemaIssue } from 'effect'
import { AppAction, AppAutomation, AppRule, checkLogic } from './logic.ts'
import { listPanels } from './panels.ts'
import { add, AppFilter, checkFilter, type Fields, findRepeats, key, list, type Problems, text } from './parts.ts'

const MAX_MANIFEST_BYTES = 64 * 1024
const MAX_CODE = 32 * 1024

type Manifest = Schemas['AppManifest']
type Read = { ok: true; manifest: Manifest } | { ok: false; problems: Problems }

const AppField = Schema.Struct({
  id: key,
  label: text(200),
  kind: Schema.Literals(['text', 'long_text', 'number', 'date', 'choice', 'choices', 'checkbox', 'reference']),
  required: Schema.Boolean,
  options: list(text(100), 0, 30),
  reference_target: Schema.optionalKey(Schema.Literals(['member', 'program', 'price', 'sale'])),
})

const AppObject = Schema.Struct({
  type: key,
  name: text(100),
  fields: list(AppField, 1, 20),
  rules: Schema.optionalKey(list(AppRule, 0, 10)),
  actions: Schema.optionalKey(list(AppAction, 0, 10)),
  automations: Schema.optionalKey(list(AppAutomation, 0, 10)),
})

const AppBlock = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal('metric'),
    title: text(100),
    object_type: key,
    filter: Schema.optionalKey(AppFilter),
  }),
  Schema.Struct({
    kind: Schema.Literal('table'),
    title: text(100),
    object_type: key,
    columns: list(key, 1, 6),
    filter: Schema.optionalKey(AppFilter),
  }),
  Schema.Struct({
    kind: Schema.Literal('screen'),
    title: text(100),
    object_type: key,
    filter: Schema.optionalKey(AppFilter),
    draw: key,
  }),
])

const AppPanels = list(
  Schema.Struct({ title: text(100), object_type: key, reference_field: key, columns: list(key, 1, 4) }),
  0,
  5,
)

export const ManifestSchema = Schema.Struct({
  schema_version: Schema.Literal(1),
  name: text(60),
  icon: Schema.Literals(['item', 'activity', 'schedule', 'location', 'people', 'products', 'time']),
  objects: list(AppObject, 1, 10),
  pages: list(Schema.Struct({ slug: key, title: text(100), blocks: list(AppBlock, 1, 12) }), 1, 5),
  member_panels: AppPanels,
  program_panels: Schema.optionalKey(AppPanels),
  sale_panels: Schema.optionalKey(AppPanels),
  code: Schema.optionalKey(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(MAX_CODE))),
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
    for (const index of findRepeats(fields.map(({ id }) => id))) add(problems, `${path}.${index}.id`, 'is used twice')
    for (const [f, field] of fields.entries()) {
      const offers = field.kind === 'choice' || field.kind === 'choices'
      if (offers !== field.options.length > 0) {
        add(problems, `${path}.${f}.options`, offers ? 'needs options' : 'only fits a choice field')
      }
      if (findRepeats(field.options).length > 0) add(problems, `${path}.${f}.options`, 'has the same option twice')
      if ((field.kind === 'reference') !== (field.reference_target !== undefined)) {
        const message = field.kind === 'reference' ? 'needs a target' : 'only fits a reference field'
        add(problems, `${path}.${f}.reference_target`, message)
      }
    }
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
  for (const index of findRepeats(pages.map(({ slug }) => slug))) add(problems, `pages.${index}.slug`, 'is used twice')

  for (const [p, page] of pages.entries()) {
    for (const [b, block] of page.blocks.entries()) {
      const path = `pages.${p}.blocks.${b}`
      const fields = fieldsOf.get(block.object_type)
      if (!fields) {
        add(problems, `${path}.object_type`, 'is not an object of this app')
        continue
      }
      if (block.kind === 'table') checkColumns(fields, block.columns, `${path}.columns`, problems)
      if (block.filter) checkFilter(fields, block.filter, `${path}.filter`, problems)
    }
  }

  for (const { target, part, index, panel } of listPanels(manifest)) {
    const path = `${part}.${index}`
    const fields = fieldsOf.get(panel.object_type)
    if (!fields) {
      add(problems, `${path}.object_type`, 'is not an object of this app')
      continue
    }
    if (fields.find(({ id }) => id === panel.reference_field)?.reference_target !== target) {
      add(problems, `${path}.reference_field`, `is not a field that points at a ${target}`)
    }
    checkColumns(fields, panel.columns, `${path}.columns`, problems)
  }
}

function checkCode({ objects, pages, code }: Manifest, problems: Problems): void {
  const uses = objects.flatMap(({ actions = [] }, o) =>
    actions.flatMap(({ id, code: used }, a) => (used ? [{ id, path: `objects.${o}.actions.${a}` }] : [])),
  )
  const screens = pages.flatMap(({ blocks }, p) =>
    blocks.flatMap((block, b) => (block.kind === 'screen' ? [{ draw: block.draw, path: `pages.${p}.blocks.${b}.draw` }] : [])),
  )
  if (code === undefined) {
    for (const { path } of uses) add(problems, `${path}.code`, 'needs the code of the app')
    for (const { path } of screens) add(problems, path, 'needs the code of the app')
  } else if (uses.length + screens.length === 0) add(problems, 'code', 'is not used by an action or a screen')
  const actionIds = new Set(objects.flatMap(({ actions = [] }) => actions.map(({ id }) => id)))
  for (const { draw, path } of screens) {
    if (actionIds.has(draw)) add(problems, path, 'is the id of an action')
  }
  for (const index of findRepeats(uses.map(({ id }) => id))) {
    add(problems, `${uses[index]?.path}.id`, 'is the name of another action with code')
  }
}

export function readManifest(raw: unknown): Read {
  const decoded = decode(raw)
  if (Exit.isFailure(decoded)) return { ok: false, problems: shapeProblems(decoded.cause) }
  const manifest = decoded.value
  const problems: Problems = {}
  if (new TextEncoder().encode(JSON.stringify(manifest)).length > MAX_MANIFEST_BYTES) {
    add(problems, 'manifest', 'is too large')
  }
  checkObjects(manifest, problems)
  checkUses(manifest, problems)
  checkCode(manifest, problems)
  return Object.keys(problems).length > 0 ? { ok: false, problems } : { ok: true, manifest }
}
