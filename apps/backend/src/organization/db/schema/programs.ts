import { sql } from 'drizzle-orm'
import { index, integer, sqliteTable, text, unique, uniqueIndex } from 'drizzle-orm/sqlite-core'
import { locations } from './core.ts'
import { PROGRAM_KINDS } from './types.ts'

export const programs = sqliteTable(
  'programs',
  {
    id: text('id').primaryKey(),
    organizationId: text('organization_id').notNull(),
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
    organizationId: text('organization_id').notNull(),
    programId: text('program_id').notNull().references(() => programs.id),
    organizationMembershipId: text('organization_membership_id').notNull(),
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
    organizationId: text('organization_id').notNull(),
    programId: text('program_id').notNull().references(() => programs.id),
    hostId: text('host_id'),
    startsAt: text('starts_at').notNull(),
    endsAt: text('ends_at').notNull(),
    capacity: integer('capacity').notNull(),
    cancelledAt: text('cancelled_at'),
    cancelReason: text('cancel_reason'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    uniqueIndex('index_occurrences_one_per_start')
      .on(table.programId, table.startsAt)
      .where(sql`${table.hostId} IS NULL`),
    uniqueIndex('index_occurrences_one_live_per_host')
      .on(table.hostId, table.startsAt)
      .where(sql`${table.hostId} IS NOT NULL AND ${table.cancelledAt} IS NULL`),
    index('index_occurrences_org_starts_at').on(table.organizationId, table.startsAt),
  ],
)

export const hostHours = sqliteTable(
  'host_hours',
  {
    id: text('id').primaryKey(),
    organizationId: text('organization_id').notNull(),
    hostId: text('host_id').notNull(),
    locationId: text('location_id').notNull().references(() => locations.id),
    weekday: integer('weekday').notNull(),
    startsAt: text('starts_at').notNull(),
    endsAt: text('ends_at').notNull(),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [index('index_host_hours_host').on(table.organizationId, table.hostId)],
)

export const hostTimeOff = sqliteTable(
  'host_time_off',
  {
    id: text('id').primaryKey(),
    organizationId: text('organization_id').notNull(),
    hostId: text('host_id').notNull(),
    startsAt: text('starts_at').notNull(),
    endsAt: text('ends_at').notNull(),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [index('index_host_time_off_host').on(table.organizationId, table.hostId, table.endsAt)],
)

export type HostHoursRow = typeof hostHours.$inferSelect
export type ProgramRow = typeof programs.$inferSelect
export type OccurrenceRow = typeof occurrences.$inferSelect
