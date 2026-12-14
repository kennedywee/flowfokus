import { sql } from 'drizzle-orm'
import { check, foreignKey, index, integer, sqliteTable, text, unique, uniqueIndex } from 'drizzle-orm/sqlite-core'
import { locations, organizationMemberships, organizations } from './core.ts'
import { PROGRAM_KINDS } from './types.ts'

export const programs = sqliteTable(
  'programs',
  {
    id: text('id').primaryKey(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organizations.id),
    locationId: text('location_id').notNull(),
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
    unique('programs_id_org_unique').on(table.id, table.organizationId),
    uniqueIndex('index_programs_org_idempotency')
      .on(table.organizationId, table.idempotencyKey)
      .where(sql`${table.idempotencyKey} IS NOT NULL`),
    foreignKey({
      columns: [table.locationId, table.organizationId],
      foreignColumns: [locations.id, locations.organizationId],
      name: 'programs_location_org_fk',
    }),
    check('programs_kind', sql`${table.kind} IN ('group_class', 'event', 'appointment')`),
    check('programs_capacity_positive', sql`${table.capacity} > 0`),
    check('programs_duration_range', sql`${table.durationMinutes} > 0 AND ${table.durationMinutes} <= 1440`),
  ],
)

export const programHosts = sqliteTable(
  'program_hosts',
  {
    id: text('id').primaryKey(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organizations.id),
    programId: text('program_id').notNull(),
    organizationMembershipId: text('organization_membership_id').notNull(),
    position: integer('position').notNull().default(0),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    unique('program_hosts_program_membership_unique').on(table.programId, table.organizationMembershipId),
    foreignKey({
      columns: [table.programId, table.organizationId],
      foreignColumns: [programs.id, programs.organizationId],
      name: 'program_hosts_program_org_fk',
    }),
    foreignKey({
      columns: [table.organizationMembershipId, table.organizationId],
      foreignColumns: [organizationMemberships.id, organizationMemberships.organizationId],
      name: 'program_hosts_membership_org_fk',
    }),
  ],
)

export const occurrences = sqliteTable(
  'occurrences',
  {
    id: text('id').primaryKey(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organizations.id),
    programId: text('program_id').notNull(),
    startsAt: text('starts_at').notNull(),
    endsAt: text('ends_at').notNull(),
    capacity: integer('capacity').notNull(),
    cancelledAt: text('cancelled_at'),
    cancelReason: text('cancel_reason'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    unique('occurrences_id_org_unique').on(table.id, table.organizationId),
    unique('occurrences_program_starts_unique').on(table.programId, table.startsAt),
    index('index_occurrences_org_starts_at').on(table.organizationId, table.startsAt),
    foreignKey({
      columns: [table.programId, table.organizationId],
      foreignColumns: [programs.id, programs.organizationId],
      name: 'occurrences_program_org_fk',
    }),
    check('occurrences_capacity_positive', sql`${table.capacity} > 0`),
    check('occurrences_positive_length', sql`${table.endsAt} > ${table.startsAt}`),
    check(
      'occurrences_cancel_shape',
      sql`(${table.cancelledAt} IS NULL AND ${table.cancelReason} IS NULL) OR (${table.cancelledAt} IS NOT NULL AND ${table.cancelReason} IS NOT NULL AND length(trim(${table.cancelReason})) > 0)`,
    ),
  ],
)

export type ProgramRow = typeof programs.$inferSelect
export type OccurrenceRow = typeof occurrences.$inferSelect
