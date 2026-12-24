import type { Schemas } from '@flowfokus/api'
import { and, desc, eq } from 'drizzle-orm'
import { Effect } from 'effect'
import { loadUserNames } from '../../../directory/staff.ts'
import { Database } from '../../db/client.ts'
import {
  bookings,
  metaobjectLinks,
  type MetaobjectEntryRow,
  metaobjectEntries,
  occurrences,
  programs,
} from '../../db/schema.ts'

const loadSessions = Effect.fn('Forms.loadSessions')(function* (organizationId: string, memberId: string) {
  const database = yield* Database
  const rows = yield* database.query((db) =>
    db
      .select({
        entryId: metaobjectLinks.entryId,
        occurrenceId: occurrences.id,
        startsAt: occurrences.startsAt,
        programName: programs.name,
      })
      .from(metaobjectLinks)
      .innerJoin(bookings, and(eq(bookings.id, metaobjectLinks.targetId), eq(metaobjectLinks.targetType, 'booking')))
      .innerJoin(occurrences, eq(occurrences.id, bookings.occurrenceId))
      .innerJoin(programs, eq(programs.id, occurrences.programId))
      .where(and(eq(metaobjectLinks.organizationId, organizationId), eq(bookings.holderMemberId, memberId))),
  )
  return new Map(rows.map((row) => [row.entryId, row]))
})

export const serializeFormRecords = Effect.fn('Forms.serializeFormRecords')(function* (
  organizationId: string,
  memberId: string,
  records: readonly MetaobjectEntryRow[],
) {
  if (records.length === 0) return []
  const sessions = yield* loadSessions(organizationId, memberId)
  const names = yield* loadUserNames(records.flatMap((record) => record.recordedByUserId ?? []))
  return records.map((record): Schemas['FormRecord'] => {
    const session = sessions.get(record.id)
    return {
      id: record.id,
      form_id: record.definitionId,
      name: record.name,
      body: record.body,
      fields: record.fields,
      values: record.values,
      recorded_at: record.createdAt,
      recorded_by: record.recordedByUserId ? (names.get(record.recordedByUserId) ?? null) : null,
      session: session
        ? { occurrence_id: session.occurrenceId, program_name: session.programName, starts_at: session.startsAt }
        : null,
    }
  })
})

export const loadMemberFormRecords = Effect.fn('Forms.loadMemberFormRecords')(function* (
  organizationId: string,
  memberId: string,
) {
  const database = yield* Database
  const rows = yield* database.query((db) =>
    db
      .select({ record: metaobjectEntries })
      .from(metaobjectEntries)
      .innerJoin(metaobjectLinks, eq(metaobjectLinks.entryId, metaobjectEntries.id))
      .where(
        and(
          eq(metaobjectEntries.organizationId, organizationId),
          eq(metaobjectLinks.targetType, 'member'),
          eq(metaobjectLinks.targetId, memberId),
        ),
      )
      .orderBy(desc(metaobjectEntries.createdAt), desc(metaobjectEntries.id))
      .limit(100),
  )
  return yield* serializeFormRecords(
    organizationId,
    memberId,
    rows.map((row) => row.record),
  )
})
