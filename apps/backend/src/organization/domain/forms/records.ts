import { and, eq } from 'drizzle-orm'
import { Effect, Predicate } from 'effect'
import { apiError } from '../../../http/errors.ts'
import { Database, transact } from '../../db/client.ts'
import {
  type MetaobjectDefinitionRow,
  type MetaobjectLinkTarget,
  metaobjectLinks,
  metaobjectEntries,
  type StoredValues,
} from '../../db/schema.ts'
import { formVersion, loadLiveForms, requireLiveForm } from './definitions.ts'
import { checkValues } from './values.ts'

interface LinkTarget {
  type: MetaobjectLinkTarget
  id: string
}

const formChanged = (form: MetaobjectDefinitionRow) =>
  apiError(422, 'answers_invalid', `${form.name} is new or changed. Read it and answer again.`)

const saveRecord = Effect.fn('Forms.saveRecord')(function* (
  form: MetaobjectDefinitionRow,
  values: StoredValues,
  targets: readonly LinkTarget[],
  options: { recordedByUserId: string | null; nowIso: string },
) {
  const { organizationId } = form
  const record = {
    id: crypto.randomUUID(),
    organizationId,
    definitionId: form.id,
    handle: null,
    name: form.name,
    body: form.body,
    fields: form.fields,
    values,
    recordedByUserId: options.recordedByUserId,
    archivedAt: null,
    createdAt: options.nowIso,
    updatedAt: null,
  }
  const database = yield* Database
  yield* database.batch((db) => [
    db.insert(metaobjectEntries).values(record),
    ...targets.map((target) =>
      db.insert(metaobjectLinks).values({
        id: crypto.randomUUID(),
        organizationId,
        entryId: record.id,
        targetType: target.type,
        targetId: target.id,
        createdAt: options.nowIso,
      }),
    ),
  ])
  return record
}, transact)

export const recordFormForMember = Effect.fn('Forms.recordFormForMember')(function* (
  organizationId: string,
  memberId: string,
  body: Record<string, unknown>,
  options: { recordedByUserId: string; nowIso: string },
) {
  const form = yield* requireLiveForm(organizationId, Predicate.isString(body.form_id) ? body.form_id : '')
  if (body.version !== formVersion(form)) return yield* formChanged(form)
  const { values, errors } = checkValues(form.fields, body.values)
  if (Object.keys(errors).length > 0) {
    return yield* apiError(422, 'answers_invalid', `${form.name} is not complete.`, errors)
  }
  return yield* saveRecord(form, values, [{ type: 'member', id: memberId }], options)
}, transact)

export const loadFormsToAsk = Effect.fn('Forms.loadFormsToAsk')(function* (
  organizationId: string,
  memberId: string,
  programId: string,
) {
  const forms = (yield* loadLiveForms(organizationId)).filter(
    (form) => form.asked !== 'never' && (form.programIds.length === 0 || form.programIds.includes(programId)),
  )
  if (!forms.some((form) => form.asked === 'once')) return forms

  const database = yield* Database
  const answered = yield* database.query((db) =>
    db
      .selectDistinct({ id: metaobjectEntries.definitionId })
      .from(metaobjectEntries)
      .innerJoin(metaobjectLinks, eq(metaobjectLinks.entryId, metaobjectEntries.id))
      .where(
        and(
          eq(metaobjectEntries.organizationId, organizationId),
          eq(metaobjectLinks.targetType, 'member'),
          eq(metaobjectLinks.targetId, memberId),
        ),
      ),
  )
  const answeredIds = new Set(answered.map((row) => row.id))
  return forms.filter((form) => form.asked === 'every_booking' || !answeredIds.has(form.id))
})

interface Answer {
  version: unknown
  values: unknown
}

function readAnswers(raw: unknown): Map<string, Answer> {
  const answers = new Map<string, Answer>()
  if (!Array.isArray(raw)) return answers
  for (const answer of raw) {
    if (Predicate.hasProperty(answer, 'form_id') && Predicate.isString(answer.form_id)) {
      answers.set(answer.form_id, {
        version: Predicate.hasProperty(answer, 'version') ? answer.version : undefined,
        values: Predicate.hasProperty(answer, 'values') ? answer.values : undefined,
      })
    }
  }
  return answers
}

const recordAnswers = Effect.fn('Forms.recordAnswers')(function* (
  forms: readonly MetaobjectDefinitionRow[],
  targets: readonly LinkTarget[],
  rawAnswers: unknown,
  options: { recordedByUserId: string | null; nowIso: string },
) {
  const answers = readAnswers(rawAnswers)
  const errors: Record<string, string[]> = {}
  for (const form of forms) {
    const answer = answers.get(form.id)
    if (answer && answer.version !== formVersion(form)) return yield* formChanged(form)
    const checked = checkValues(form.fields, answer?.values)
    Object.assign(errors, checked.errors)
    if (Object.keys(checked.errors).length === 0) {
      if (!answer) return yield* formChanged(form)
      yield* saveRecord(form, checked.values, targets, options)
    }
  }
  if (Object.keys(errors).length > 0) {
    return yield* apiError(422, 'answers_invalid', 'Some answers are missing or not valid.', errors)
  }
})

export const recordBookingAnswers = Effect.fn('Forms.recordBookingAnswers')(function* (
  booking: { organizationId: string; memberId: string; programId: string; bookingIds: readonly string[] },
  rawAnswers: unknown,
  nowIso: string,
) {
  const forms = yield* loadFormsToAsk(booking.organizationId, booking.memberId, booking.programId)
  const targets: LinkTarget[] = [
    { type: 'member', id: booking.memberId },
    ...booking.bookingIds.map((id) => ({ type: 'booking', id }) as const),
  ]
  yield* recordAnswers(forms, targets, rawAnswers, { recordedByUserId: null, nowIso })
}, transact)

export const recordNewMemberAnswers = Effect.fn('Forms.recordNewMemberAnswers')(function* (
  member: { organizationId: string; memberId: string },
  rawAnswers: unknown,
  options: { recordedByUserId: string; nowIso: string },
) {
  const forms = (yield* loadLiveForms(member.organizationId)).filter((form) => form.onNewMember)
  yield* recordAnswers(forms, [{ type: 'member', id: member.memberId }], rawAnswers, options)
}, transact)
