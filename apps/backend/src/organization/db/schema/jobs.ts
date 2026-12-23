import { index, integer, sqliteTable, text, unique } from 'drizzle-orm/sqlite-core'
import { JOB_KINDS } from './types.ts'

export const scheduledJobs = sqliteTable(
  'scheduled_jobs',
  {
    id: text('id').primaryKey(),
    organizationId: text('organization_id').notNull(),
    kind: text('kind', { enum: JOB_KINDS }).notNull(),
    subjectId: text('subject_id').notNull(),
    runAt: text('run_at').notNull(),
    attempts: integer('attempts').notNull().default(0),
    lastError: text('last_error'),
    failedAt: text('failed_at'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    unique('scheduled_jobs_kind_subject_unique').on(table.kind, table.subjectId),
    index('index_scheduled_jobs_due').on(table.failedAt, table.runAt),
  ],
)

export type ScheduledJobRow = typeof scheduledJobs.$inferSelect
