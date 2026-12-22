import type { Schemas } from '@flowfokus/api'
import { and, desc, eq, inArray } from 'drizzle-orm'
import { Effect } from 'effect'
import { loadUserNames } from '../../../directory/staff.ts'
import { Database } from '../../db/client.ts'
import {
  bookings,
  objectLinks,
  type ObjectRecordRow,
  objectRecords,
  occurrences,
  programs,
} from '../../db/schema.ts'

const loadSessions = Effect.fn('Forms.loadSessions')(function* (organizationId: string, recordIds: string[]) {
  const database = yield* Database
  const rows = yield* database.query((db) =>
    db
      .select({
        recordId: objectLinks.recordId,
        occurrenceId: occurrences.id,
        startsAt: occurrences.startsAt,
        programName: programs.name,
      })
      .from(objectLinks)
      .innerJoin(bookings, and(eq(bookings.id, objectLinks.targetId), eq(objectLinks.targetType, 'booking')))
      .innerJoin(occurrences, eq(occurrences.id, bookings.occurrenceId))
      .innerJoin(programs, eq(programs.id, occurrences.programId))
      .where(and(eq(objectLinks.organizationId, organizationId), inArray(objectLinks.recordId, recordIds))),
  )
  return new Map(rows.map((row) => [row.recordId, row]))
})

export const serializeFormRecords = Effect.fn('Forms.serializeFormRecords')(function* (
  organizationId: string,
  records: readonly ObjectRecordRow[],
) {
  if (records.length === 0) return []
  const sessions = yield* loadSessions(
    organizationId,
    records.map((record) => record.id),
  )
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
      .select({ record: objectRecords })
      .from(objectRecords)
      .innerJoin(objectLinks, eq(objectLinks.recordId, objectRecords.id))
      .where(
        and(
          eq(objectRecords.organizationId, organizationId),
          eq(objectLinks.targetType, 'member'),
          eq(objectLinks.targetId, memberId),
        ),
      )
      .orderBy(desc(objectRecords.createdAt), desc(objectRecords.id))
      .limit(100),
  )
  return yield* serializeFormRecords(
    organizationId,
    rows.map((row) => row.record),
  )
})
