import { index, integer, sqliteTable, text, unique } from 'drizzle-orm/sqlite-core'
import { ACTOR_TYPES, EVENT_TYPES, type EventPayloads, type EventType } from './types.ts'

export const events = sqliteTable(
  'events',
  {
    sequence: integer('sequence').primaryKey({ autoIncrement: true }),
    id: text('id').notNull(),
    organizationId: text('organization_id').notNull(),
    type: text('type', { enum: EVENT_TYPES }).notNull(),
    subjectId: text('subject_id').notNull(),
    actorType: text('actor_type', { enum: ACTOR_TYPES }).notNull(),
    actorId: text('actor_id'),
    groupId: text('group_id').notNull(),
    payload: text('payload', { mode: 'json' }).$type<EventPayloads[EventType]>().notNull(),
    occurredAt: text('occurred_at').notNull(),
  },
  (table) => [
    unique('events_id_unique').on(table.id),
    index('index_events_subject').on(table.subjectId, table.sequence),
    index('index_events_occurred').on(table.occurredAt),
  ],
)
