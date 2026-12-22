import type { Schemas } from '@flowfokus/api'
import { Cause, Exit, Option, Schema, SchemaIssue } from 'effect'

const MAX_MANIFEST_BYTES = 64 * 1024

type Manifest = Schemas['AppManifest']
export type Problems = Record<string, string[]>
type Read = { ok: true; manifest: Manifest } | { ok: false; problems: Problems }

const text = (max: number) => Schema.Trim.check(Schema.isMinLength(1), Schema.isMaxLength(max))
const key = Schema.String.check(Schema.isMaxLength(60), Schema.isPattern(/^[a-z0-9]+(?:[-_][a-z0-9]+)*$/))
const list = <S extends Schema.Top>(item: S, min: number, max: number) =>
  Schema.mutable(Schema.Array(item).check(Schema.isMinLength(min), Schema.isMaxLength(max)))

const AppField = Schema.Struct({
  id: key,
  label: text(200),
  kind: Schema.Literals(['text', 'long_text', 'number', 'date', 'choice', 'choices', 'checkbox', 'reference']),
  required: Schema.Boolean,
  options: list(text(100), 0, 30),
  reference_target: Schema.optionalKey(Schema.Literals(['member', 'program'])),
})

const AppObject = Schema.Struct({ type: key, name: text(100), fields: list(AppField, 1, 20) })

const AppFilter = Schema.Struct({ field: key, value: Schema.Union([Schema.String, Schema.Boolean]) })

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
])

export const ManifestSchema = Schema.Struct({
  schema_version: Schema.Literal(1),
  name: text(60),
  icon: Schema.Literals(['item', 'activity', 'schedule', 'location', 'people', 'products', 'time']),
  objects: list(AppObject, 1, 10),
  pages: list(Schema.Struct({ slug: key, title: text(100), blocks: list(AppBlock, 1, 12) }), 1, 5),
  member_panels: list(
    Schema.Struct({ title: text(100), object_type: key, reference_field: key, columns: list(key, 1, 4) }),
    0,
    5,
  ),
})

const decode = Schema.decodeUnknownExit(ManifestSchema, { errors: 'all', onExcessProperty: 'error' })
const formatIssue = SchemaIssue.makeFormatterStandardSchemaV1()

function add(problems: Problems, path: string, message: string): void {
  problems[path] = [...(problems[path] ?? []), message]
}

export function shapeProblems(cause: Cause.Cause<Schema.SchemaError>, root = 'manifest'): Problems {
  const problems: Problems = {}
  const error = Option.getOrThrow(Cause.findErrorOption(cause))
  for (const { path, message } of formatIssue(error.issue).issues) {
    add(problems, (path ?? []).map(String).join('.') || root, message)
  }
  return problems
}

function findRepeats(values: readonly string[]): number[] {
  return values.flatMap((value, index) => (values.indexOf(value) < index ? [index] : []))
}

function checkObjects({ objects }: Manifest, problems: Problems): void {
  for (const index of findRepeats(objects.map(({ type }) => type))) add(problems, `objects.${index}.type`, 'is used twice')
  for (const [o, { fields }] of objects.entries()) {
    const path = `objects.${o}.fields`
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

type Fields = Schemas['AppField'][]

function checkColumns(fields: Fields, columns: readonly string[], path: string, problems: Problems): void {
  for (const [index, column] of columns.entries()) {
    if (!fields.some(({ id }) => id === column)) add(problems, `${path}.${index}`, 'is not a field of the object')
  }
  for (const index of findRepeats(columns)) add(problems, `${path}.${index}`, 'is used twice')
}

function checkFilter(fields: Fields, filter: Schemas['AppFilter'], path: string, problems: Problems): void {
  const field = fields.find(({ id }) => id === filter.field)
  if (field?.kind !== 'choice' && field?.kind !== 'checkbox') {
    return add(problems, `${path}.field`, 'is not a choice or checkbox field of the object')
  }
  const fits =
    field.kind === 'checkbox'
      ? typeof filter.value === 'boolean'
      : typeof filter.value === 'string' && field.options.includes(filter.value)
  if (!fits) add(problems, `${path}.value`, 'does not fit the field')
}

function checkUses({ objects, pages, member_panels }: Manifest, problems: Problems): void {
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

  for (const [p, panel] of member_panels.entries()) {
    const path = `member_panels.${p}`
    const fields = fieldsOf.get(panel.object_type)
    if (!fields) {
      add(problems, `${path}.object_type`, 'is not an object of this app')
      continue
    }
    if (fields.find(({ id }) => id === panel.reference_field)?.reference_target !== 'member') {
      add(problems, `${path}.reference_field`, 'is not a field that points at a member')
    }
    checkColumns(fields, panel.columns, `${path}.columns`, problems)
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
  return Object.keys(problems).length > 0 ? { ok: false, problems } : { ok: true, manifest }
}
