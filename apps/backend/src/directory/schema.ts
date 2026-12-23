import { sql } from 'drizzle-orm'
import { integer, sqliteTable, text, unique, uniqueIndex } from 'drizzle-orm/sqlite-core'

const MEMBERSHIP_STATUSES = ['active', 'inactive', 'pending'] as const
const FEATURE_STATES = ['off', 'labs', 'on'] as const
const WORKOS_EVENT_STATUSES = ['pending', 'processed', 'ignored', 'failed'] as const

export const organizations = sqliteTable(
  'organizations',
  {
    id: text('id').primaryKey(),
    workosId: text('workos_id').unique(),
    name: text('name').notNull(),
    slug: text('slug').notNull().unique(),
    timezone: text('timezone').notNull().default('UTC'),
    currency: text('currency').notNull(),
    published: integer('published', { mode: 'boolean' }).notNull().default(false),
    workosUpdatedAt: text('workos_updated_at'),
    workosDeletedAt: text('workos_deleted_at'),
    workosSyncedAt: text('workos_synced_at'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
)

export const users = sqliteTable('users', {
  id: text('id').primaryKey(),
  workosId: text('workos_id').notNull().unique(),
  email: text('email').notNull(),
  firstName: text('first_name'),
  lastName: text('last_name'),
  workosUpdatedAt: text('workos_updated_at'),
  workosDeletedAt: text('workos_deleted_at'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
})

export const organizationMemberships = sqliteTable(
  'organization_memberships',
  {
    id: text('id').primaryKey(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organizations.id),
    userId: text('user_id')
      .notNull()
      .references(() => users.id),
    workosId: text('workos_id').unique(),
    role: text('role').notNull(),
    status: text('status', { enum: MEMBERSHIP_STATUSES }).notNull().default('active'),
    workosUpdatedAt: text('workos_updated_at'),
    workosDeletedAt: text('workos_deleted_at'),
    syncedAt: text('synced_at'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    uniqueIndex('index_organization_memberships_live')
      .on(table.organizationId, table.userId)
      .where(sql`${table.workosDeletedAt} IS NULL`),
  ],
)

// WHY: Nothing reads this table now. It stays for one release, because the previous Worker still reads it (#221).
export const features = sqliteTable(
  'features',
  {
    id: text('id').primaryKey(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organizations.id),
    key: text('key').notNull(),
    state: text('state', { enum: FEATURE_STATES }).notNull().default('off'),
    enabled: integer('enabled', { mode: 'boolean' }).notNull().default(false),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    unique('features_org_key_unique').on(table.organizationId, table.key),
  ],
)

export const workosEvents = sqliteTable(
  'workos_events',
  {
    id: text('id').primaryKey(),
    workosId: text('workos_id').notNull().unique(),
    eventType: text('event_type').notNull(),
    subjectId: text('subject_id'),
    organizationWorkosId: text('organization_workos_id'),
    occurredAt: text('occurred_at').notNull(),
    payload: text('payload', { mode: 'json' }).$type<Record<string, unknown>>().notNull(),
    status: text('status', { enum: WORKOS_EVENT_STATUSES }).notNull().default('pending'),
    outcome: text('outcome'),
    attempts: integer('attempts').notNull().default(0),
    lastError: text('last_error'),
    processedAt: text('processed_at'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
)

export type OrganizationRow = typeof organizations.$inferSelect
export type UserRow = typeof users.$inferSelect
