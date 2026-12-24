import type { Schemas } from '@flowfokus/api'
import { and, asc, eq, isNull, sql } from 'drizzle-orm'
import { Effect, Predicate } from 'effect'
import { apiError } from '../../../http/errors.ts'
import { requestFingerprint } from '../../../http/idempotency.ts'
import { Database, transact } from '../../db/client.ts'
import { type FormAsked, type MetaobjectDefinitionRow, metaobjectDefinitions, programs } from '../../db/schema.ts'
import { freeKey } from '../objects/keys.ts'
import { loadTypes } from '../objects/types.ts'
import { readFields } from './fields.ts'

const MAX_NAME = 100
const MAX_BODY = 20_000
const MAX_FORMS = 50

const isAsked = (value: unknown): value is FormAsked =>
  value === 'never' || value === 'once' || value === 'every_booking'

export const formVersion = ({ name, body, fields }: MetaobjectDefinitionRow) =>
  requestFingerprint({ name, body, fields: fields.map(({ highlight: _highlight, ...shown }) => shown) })

export function serializeForm(row: MetaobjectDefinitionRow): Schemas['Form'] {
  return {
    id: row.id,
    version: formVersion(row),
    name: row.name,
    body: row.body,
    asked: row.asked,
    on_new_member: row.onNewMember,
    program_ids: row.programIds,
    fields: row.fields,
    archived_at: row.archivedAt,
  }
}

export const loadLiveForms = Effect.fn('Forms.loadLiveForms')(function* (organizationId: string) {
  const database = yield* Database
  return yield* database.query((db) =>
    db
      .select()
      .from(metaobjectDefinitions)
      .where(
        and(
          eq(metaobjectDefinitions.organizationId, organizationId),
          eq(metaobjectDefinitions.kind, 'form'),
          isNull(metaobjectDefinitions.archivedAt),
        ),
      )
      .orderBy(asc(sql`lower(${metaobjectDefinitions.name})`), asc(metaobjectDefinitions.id)),
  )
})

export const requireLiveForm = Effect.fn('Forms.requireLiveForm')(function* (organizationId: string, formId: string) {
  const form = (yield* loadLiveForms(organizationId)).find((row) => row.id === formId)
  return form ?? (yield* apiError(404, 'not_found', 'The record was not found.'))
})

const readProgramIds = Effect.fnUntraced(function* (organizationId: string, raw: unknown) {
  if (!Array.isArray(raw) || !raw.every(Predicate.isString)) return null
  const ids = [...new Set(raw)]
  if (ids.length === 0) return ids
  const database = yield* Database
  const found = yield* database.query((db) =>
    db.select({ id: programs.id }).from(programs).where(eq(programs.organizationId, organizationId)),
  )
  const known = new Set(found.map((program) => program.id))
  return ids.every((id) => known.has(id)) ? ids : null
})

const readFormInput = Effect.fnUntraced(function* (
  organizationId: string,
  body: Record<string, unknown>,
  current: MetaobjectDefinitionRow | null,
) {
  const errors: Record<string, string[]> = {}
  const name = Predicate.isString(body.name) ? body.name.trim() : body.name === undefined ? (current?.name ?? '') : ''
  if (!name) errors.name = ["can't be blank"]
  if (name.length > MAX_NAME) errors.name = [`is too long (maximum is ${MAX_NAME} characters)`]

  const text = Predicate.isString(body.body) ? body.body.trim() || null : body.body === undefined ? (current?.body ?? null) : null
  if (text && text.length > MAX_BODY) errors.body = [`is too long (maximum is ${MAX_BODY} characters)`]

  const asked = body.asked === undefined ? (current?.asked ?? 'never') : body.asked
  if (!isAsked(asked)) errors.asked = ['is not included in the list']

  const onNewMember = body.on_new_member === undefined ? (current?.onNewMember ?? false) : body.on_new_member === true

  const programIds =
    body.program_ids === undefined
      ? (current?.programIds ?? [])
      : yield* readProgramIds(organizationId, body.program_ids)
  if (!programIds) errors.program_ids = ['has a program that was not found']

  const fields =
    body.fields === undefined && current
      ? ({ ok: true, value: current.fields } as const)
      : readFields(body.fields, current?.fields ?? [])
  if (!fields.ok) errors.fields = [fields.error]

  if (Object.keys(errors).length > 0 || !isAsked(asked) || !programIds || !fields.ok) {
    return yield* apiError(422, 'validation_failed', 'Form is invalid.', errors)
  }
  return { name, body: text, asked, onNewMember, programIds, fields: fields.value }
})

export const createForm = Effect.fn('Forms.createForm')(function* (
  organizationId: string,
  body: Record<string, unknown>,
  nowIso: string,
) {
  const input = yield* readFormInput(organizationId, body, null)
  if ((yield* loadLiveForms(organizationId)).length >= MAX_FORMS) {
    return yield* apiError(422, 'validation_failed', `A business can have at most ${MAX_FORMS} forms.`)
  }
  const row = {
    id: crypto.randomUUID(),
    organizationId,
    appId: null,
    kind: 'form' as const,
    type: freeKey(input.name, 'form', yield* loadTypes(organizationId)),
    ...input,
    rules: [],
    actions: [],
    automations: [], sectionOrder: [],
    archivedAt: null,
    createdAt: nowIso,
    updatedAt: nowIso,
  }
  const database = yield* Database
  yield* database.query((db) => db.insert(metaobjectDefinitions).values(row))
  return row
}, transact)

export const updateForm = Effect.fn('Forms.updateForm')(function* (
  organizationId: string,
  formId: string,
  body: Record<string, unknown>,
  nowIso: string,
) {
  const current = yield* requireLiveForm(organizationId, formId)
  const input = { ...(yield* readFormInput(organizationId, body, current)), updatedAt: nowIso }
  const database = yield* Database
  yield* database.query((db) => db.update(metaobjectDefinitions).set(input).where(eq(metaobjectDefinitions.id, current.id)))
  return { ...current, ...input }
}, transact)

export const archiveForm = Effect.fn('Forms.archiveForm')(function* (
  organizationId: string,
  formId: string,
  nowIso: string,
) {
  const current = yield* requireLiveForm(organizationId, formId)
  const archived = { archivedAt: nowIso, updatedAt: nowIso }
  const database = yield* Database
  yield* database.query((db) => db.update(metaobjectDefinitions).set(archived).where(eq(metaobjectDefinitions.id, current.id)))
  return { ...current, ...archived }
}, transact)
