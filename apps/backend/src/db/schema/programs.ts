import { sql } from 'drizzle-orm'
import { index, integer, sqliteTable, text, unique, uniqueIndex } from 'drizzle-orm/sqlite-core'
import { locations, organizationMemberships, organizations } from './core.ts'
import { PROGRAM_KINDS } from './types.ts'

export const programs = sqliteTable(
  'programs',
  {
    id: text('id').primaryKey(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organizations.id),
    locationId: text('location_id').notNull().references(() => locations.id),
    name: text('name').notNull(),
    description: text('description'),
    kind: text('kind', { enum: PROGRAM_KINDS }).notNull(),
    capacity: integer('capacity').notNull(),
    durationMinutes: integer('duration_minutes').notNull(),
    published: integer('published', { mode: 'boolean' }).notNull().default(false),
    idempotencyKey: text('idempotency_key'),
    requestFingerprint: text('request_fingerprint'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    uniqueIndex('index_programs_org_idempotency')
      .on(table.organizationId, table.idempotencyKey)
      .where(sql`${table.idempotencyKey} IS NOT NULL`),
  ],
)

export const programHosts = sqliteTable(
  'program_hosts',
  {
    id: text('id').primaryKey(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organizations.id),
    programId: text('program_id').notNull().references(() => programs.id),
    organizationMembershipId: text('organization_membership_id')
      .notNull()
      .references(() => organizationMemberships.id),
    position: integer('position').notNull().default(0),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    unique('program_hosts_program_membership_unique').on(table.programId, table.organizationMembershipId),
  ],
)

export const occurrences = sqliteTable(
  'occurrences',
  {
    id: text('id').primaryKey(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organizations.id),
    programId: text('program_id').notNull().references(() => programs.id),
    startsAt: text('starts_at').notNull(),
    endsAt: text('ends_at').notNull(),
    capacity: integer('capacity').notNull(),
    cancelledAt: text('cancelled_at'),
    cancelReason: text('cancel_reason'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    unique('occurrences_program_starts_unique').on(table.programId, table.startsAt),
    index('index_occurrences_org_starts_at').on(table.organizationId, table.startsAt),
  ],
)

export type ProgramRow = typeof programs.$inferSelect
export type OccurrenceRow = typeof occurrences.$inferSelect
