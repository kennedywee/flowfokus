import { sql } from 'drizzle-orm'
import { check, foreignKey, index, integer, sqliteTable, text, unique, uniqueIndex } from 'drizzle-orm/sqlite-core'
import { FEATURE_STATES, MEMBERSHIP_STATUSES, WORKOS_EVENT_STATUSES } from './types.ts'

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
    saleNumberPrefix: text('sale_number_prefix').notNull().default('#'),
    saleNumberSuffix: text('sale_number_suffix').notNull().default(''),
    nextSaleNumber: integer('next_sale_number').notNull().default(1001),
    workosUpdatedAt: text('workos_updated_at'),
    workosDeletedAt: text('workos_deleted_at'),
    workosSyncedAt: text('workos_synced_at'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    check(
      'organizations_currency_format',
      sql`length(${table.currency}) = 3 AND ${table.currency} = upper(${table.currency})`,
    ),
    check(
      'organizations_next_sale_number_range',
      sql`${table.nextSaleNumber} >= 1 AND ${table.nextSaleNumber} <= 1000000000`,
    ),
  ],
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
    unique('organization_memberships_id_org_unique').on(table.id, table.organizationId),
    uniqueIndex('index_organization_memberships_live')
      .on(table.organizationId, table.userId)
      .where(sql`${table.workosDeletedAt} IS NULL`),
    check('organization_memberships_status', sql`${table.status} IN ('active', 'inactive', 'pending')`),
  ],
)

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
    check('features_state', sql`${table.state} IN ('off', 'labs', 'on')`),
    check('features_enabled_only_in_labs', sql`${table.state} = 'labs' OR ${table.enabled} = 0`),
  ],
)

export const locations = sqliteTable(
  'locations',
  {
    id: text('id').primaryKey(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organizations.id),
    name: text('name').notNull(),
    address: text('address'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    unique('locations_id_org_unique').on(table.id, table.organizationId),
    unique('locations_org_name_unique').on(table.organizationId, table.name),
  ],
)

export const members = sqliteTable(
  'members',
  {
    id: text('id').primaryKey(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organizations.id),
    userId: text('user_id').references(() => users.id),
    name: text('name').notNull(),
    email: text('email').notNull(),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    unique('members_id_org_unique').on(table.id, table.organizationId),
    uniqueIndex('index_members_org_lower_email').on(table.organizationId, sql`lower(${table.email})`),
    uniqueIndex('index_members_org_user')
      .on(table.organizationId, table.userId)
      .where(sql`${table.userId} IS NOT NULL`),
  ],
)

export const memberLinkCodes = sqliteTable(
  'member_link_codes',
  {
    id: text('id').primaryKey(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organizations.id),
    memberId: text('member_id').notNull(),
    createdByUserId: text('created_by_user_id')
      .notNull()
      .references(() => users.id),
    codeDigest: text('code_digest').notNull().unique(),
    expiresAt: text('expires_at').notNull(),
    usedAt: text('used_at'),
    usedByUserId: text('used_by_user_id').references(() => users.id),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    index('index_member_link_codes_org_member').on(table.organizationId, table.memberId),
    foreignKey({
      columns: [table.memberId, table.organizationId],
      foreignColumns: [members.id, members.organizationId],
      name: 'member_link_codes_member_org_fk',
    }),
    check('member_link_codes_use_shape', sql`(${table.usedAt} IS NULL) = (${table.usedByUserId} IS NULL)`),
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
  (table) => [
    check('workos_events_status', sql`${table.status} IN ('pending', 'processed', 'ignored', 'failed')`),
    check('workos_events_attempts_non_negative', sql`${table.attempts} >= 0`),
    check(
      'workos_events_payload_object',
      sql`json_valid(${table.payload}) AND json_type(${table.payload}) = 'object'`,
    ),
  ],
)

export type OrganizationRow = typeof organizations.$inferSelect
export type UserRow = typeof users.$inferSelect
export type MemberRow = typeof members.$inferSelect
