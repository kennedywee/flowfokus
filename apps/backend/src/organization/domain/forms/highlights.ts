import type { Schemas } from '@flowfokus/api'
import { and, desc, eq } from 'drizzle-orm'
import { Effect } from 'effect'
import { Database } from '../../db/client.ts'
import { bookings, type MetaobjectDefinitionRow, metaobjectLinks, metaobjectEntries } from '../../db/schema.ts'
import { loadLiveForms } from './definitions.ts'

const loadLatestRecords = Effect.fn('Forms.loadLatestRecords')(function* (
  organizationId: string,
  form: MetaobjectDefinitionRow,
) {
  const database = yield* Database
  const rows = yield* database.query((db) =>
    db
      .select({ memberId: metaobjectLinks.targetId, values: metaobjectEntries.values })
      .from(metaobjectEntries)
      .innerJoin(metaobjectLinks, and(eq(metaobjectLinks.entryId, metaobjectEntries.id), eq(metaobjectLinks.targetType, 'member')))
      .where(and(eq(metaobjectEntries.organizationId, organizationId), eq(metaobjectEntries.definitionId, form.id)))
      .orderBy(desc(metaobjectEntries.createdAt), desc(metaobjectEntries.id)),
  )
  const latest = new Map<string, Schemas['FormValues']>()
  for (const row of rows) if (!latest.has(row.memberId)) latest.set(row.memberId, row.values)
  return latest
})

const loadAnsweredBookings = Effect.fn('Forms.loadAnsweredBookings')(function* (
  organizationId: string,
  formId: string,
  occurrenceId: string,
) {
  const database = yield* Database
  const rows = yield* database.query((db) =>
    db
      .selectDistinct({ bookingId: bookings.id })
      .from(metaobjectEntries)
      .innerJoin(metaobjectLinks, and(eq(metaobjectLinks.entryId, metaobjectEntries.id), eq(metaobjectLinks.targetType, 'booking')))
      .innerJoin(bookings, and(eq(bookings.id, metaobjectLinks.targetId), eq(bookings.organizationId, organizationId)))
      .where(
        and(
          eq(metaobjectEntries.organizationId, organizationId),
          eq(metaobjectEntries.definitionId, formId),
          eq(bookings.occurrenceId, occurrenceId),
        ),
      ),
  )
  return new Set(rows.map(({ bookingId }) => bookingId))
})

function highlightsOf(form: MetaobjectDefinitionRow, values: Schemas['FormValues'] | undefined): Schemas['FormHighlight'][] {
  return form.fields.flatMap(({ id, label, kind, highlight }) => {
    const value = values?.[id]
    return highlight && value !== undefined ? [{ field_id: id, form_name: form.name, label, kind, value }] : []
  })
}

export const loadMemberHighlights = Effect.fn('Forms.loadMemberHighlights')(function* (
  organizationId: string,
  memberId: string,
) {
  const forms = (yield* loadLiveForms(organizationId)).filter((form) => form.fields.some((field) => field.highlight))
  const highlights: Schemas['FormHighlight'][] = []
  for (const form of forms) {
    highlights.push(...highlightsOf(form, (yield* loadLatestRecords(organizationId, form)).get(memberId)))
  }
  return highlights
})

export const addFormsToRoster = Effect.fn('Forms.addFormsToRoster')(function* (
  organizationId: string,
  roster: Schemas['Roster'],
) {
  const forms = (yield* loadLiveForms(organizationId))
    .map((form) => ({
      form,
      asks: form.asked !== 'never' && (form.programIds.length === 0 || form.programIds.includes(roster.program.id)),
    }))
    .filter(({ form, asks }) => asks || form.fields.some((field) => field.highlight))
  const answered = yield* Effect.forEach(forms, ({ form, asks }) =>
    Effect.gen(function* () {
      return {
        form,
        asks,
        records: yield* loadLatestRecords(organizationId, form),
        answeredBookings:
          asks && form.asked === 'every_booking'
            ? yield* loadAnsweredBookings(organizationId, form.id, roster.id)
            : null,
      }
    }),
  )
  const rosterBookings = roster.bookings.map((booking): Schemas['Booking'] => {
    const memberId = booking.member?.id
    if (!memberId) return booking
    return {
      ...booking,
      highlights: answered.flatMap(({ form, records }) => highlightsOf(form, records.get(memberId))),
      missing_forms: answered
        .filter(
          ({ asks, records, answeredBookings }) =>
            asks && !(answeredBookings ? answeredBookings.has(booking.id) : records.has(memberId)),
        )
        .map(({ form }) => form.name),
    }
  })
  return { ...roster, bookings: rosterBookings }
})
