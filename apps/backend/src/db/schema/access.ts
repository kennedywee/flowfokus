import { sql } from 'drizzle-orm'
import { check, foreignKey, index, integer, sqliteTable, text, unique } from 'drizzle-orm/sqlite-core'
import { locations, members, organizations, users } from './core.ts'
import { occurrences } from './programs.ts'
import { saleLineItems } from './sales.ts'
import { BENEFIT_GRANT_ORIGINS, BENEFIT_KINDS, PROGRAM_KINDS } from './types.ts'

export const memberships = sqliteTable(
  'memberships',
  {
    id: text('id').primaryKey(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organizations.id),
    memberId: text('member_id').notNull(),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    unique('memberships_id_org_unique').on(table.id, table.organizationId),
    unique('memberships_org_member_unique').on(table.organizationId, table.memberId),
    foreignKey({
      columns: [table.memberId, table.organizationId],
      foreignColumns: [members.id, members.organizationId],
      name: 'memberships_member_org_fk',
    }),
  ],
)

export const fulfillments = sqliteTable(
  'fulfillments',
  {
    id: text('id').primaryKey(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organizations.id),
    saleLineItemId: text('sale_line_item_id').notNull().unique(),
    memberId: text('member_id').notNull(),
    membershipId: text('membership_id'),
    fulfilledByUserId: text('fulfilled_by_user_id').references(() => users.id),
    fulfilledAt: text('fulfilled_at').notNull(),
    earlyReason: text('early_reason'),
    unpaidMinor: integer('unpaid_minor').notNull().default(0),
    revokedAt: text('revoked_at'),
    revokedByUserId: text('revoked_by_user_id').references(() => users.id),
    revokeReason: text('revoke_reason'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    unique('fulfillments_id_org_unique').on(table.id, table.organizationId),
    foreignKey({
      columns: [table.saleLineItemId, table.organizationId],
      foreignColumns: [saleLineItems.id, saleLineItems.organizationId],
      name: 'fulfillments_line_item_org_fk',
    }),
    foreignKey({
      columns: [table.memberId, table.organizationId],
      foreignColumns: [members.id, members.organizationId],
      name: 'fulfillments_member_org_fk',
    }),
    foreignKey({
      columns: [table.membershipId, table.organizationId],
      foreignColumns: [memberships.id, memberships.organizationId],
      name: 'fulfillments_membership_org_fk',
    }),
    check(
      'fulfillments_revoke_shape',
      sql`(${table.revokedAt} IS NULL AND ${table.revokedByUserId} IS NULL AND ${table.revokeReason} IS NULL) OR (${table.revokedAt} IS NOT NULL AND ${table.revokedByUserId} IS NOT NULL AND ${table.revokeReason} IS NOT NULL AND length(trim(${table.revokeReason})) > 0)`,
    ),
    check(
      'fulfillments_early_reason',
      sql`(${table.unpaidMinor} = 0 AND ${table.earlyReason} IS NULL) OR (${table.unpaidMinor} > 0 AND ${table.earlyReason} IS NOT NULL AND length(trim(${table.earlyReason})) > 0)`,
    ),
  ],
)

export const membershipPeriods = sqliteTable(
  'membership_periods',
  {
    id: text('id').primaryKey(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organizations.id),
    membershipId: text('membership_id').notNull(),
    fulfillmentId: text('fulfillment_id').notNull().unique(),
    startsAt: text('starts_at').notNull(),
    endsAt: text('ends_at').notNull(),
    revokedAt: text('revoked_at'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    unique('membership_periods_id_org_unique').on(table.id, table.organizationId),
    index('index_membership_periods_lookup').on(table.membershipId, table.startsAt),
    foreignKey({
      columns: [table.membershipId, table.organizationId],
      foreignColumns: [memberships.id, memberships.organizationId],
      name: 'membership_periods_membership_org_fk',
    }),
    foreignKey({
      columns: [table.fulfillmentId, table.organizationId],
      foreignColumns: [fulfillments.id, fulfillments.organizationId],
      name: 'membership_periods_fulfillment_org_fk',
    }),
    check('membership_periods_positive_length', sql`${table.endsAt} > ${table.startsAt}`),
  ],
)

export const benefitGrants = sqliteTable(
  'benefit_grants',
  {
    id: text('id').primaryKey(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organizations.id),
    memberId: text('member_id').notNull(),
    fulfillmentId: text('fulfillment_id').notNull().unique(),
    membershipPeriodId: text('membership_period_id'),
    origin: text('origin', { enum: BENEFIT_GRANT_ORIGINS }).notNull().default('purchase'),
    grantedAt: text('granted_at').notNull(),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    unique('benefit_grants_id_org_unique').on(table.id, table.organizationId),
    foreignKey({
      columns: [table.memberId, table.organizationId],
      foreignColumns: [members.id, members.organizationId],
      name: 'benefit_grants_member_org_fk',
    }),
    foreignKey({
      columns: [table.fulfillmentId, table.organizationId],
      foreignColumns: [fulfillments.id, fulfillments.organizationId],
      name: 'benefit_grants_fulfillment_org_fk',
    }),
    foreignKey({
      columns: [table.membershipPeriodId, table.organizationId],
      foreignColumns: [membershipPeriods.id, membershipPeriods.organizationId],
      name: 'benefit_grants_period_org_fk',
    }),
    check('benefit_grants_origin', sql`${table.origin} = 'purchase'`),
  ],
)

export const entitlements = sqliteTable(
  'entitlements',
  {
    id: text('id').primaryKey(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organizations.id),
    benefitGrantId: text('benefit_grant_id').notNull(),
    memberId: text('member_id').notNull(),
    locationId: text('location_id'),
    kind: text('kind', { enum: BENEFIT_KINDS }).notNull(),
    name: text('name').notNull(),
    startsAt: text('starts_at').notNull(),
    endsAt: text('ends_at').notNull(),
    usageLimit: integer('usage_limit'),
    usedCount: integer('used_count').notNull().default(0),
    revokedAt: text('revoked_at'),
    programIds: text('program_ids', { mode: 'json' }).$type<string[]>().notNull().default([]),
    programKind: text('program_kind', { enum: PROGRAM_KINDS }),
    occurrenceId: text('occurrence_id'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    unique('entitlements_id_org_unique').on(table.id, table.organizationId),
    foreignKey({
      columns: [table.benefitGrantId, table.organizationId],
      foreignColumns: [benefitGrants.id, benefitGrants.organizationId],
      name: 'entitlements_grant_org_fk',
    }),
    foreignKey({
      columns: [table.memberId, table.organizationId],
      foreignColumns: [members.id, members.organizationId],
      name: 'entitlements_member_org_fk',
    }),
    foreignKey({
      columns: [table.locationId, table.organizationId],
      foreignColumns: [locations.id, locations.organizationId],
      name: 'entitlements_location_org_fk',
    }),
    foreignKey({
      columns: [table.occurrenceId, table.organizationId],
      foreignColumns: [occurrences.id, occurrences.organizationId],
      name: 'entitlements_occurrence_org_fk',
    }),
    check('entitlements_kind', sql`${table.kind} IN ('gym_access', 'program_access')`),
    check('entitlements_positive_length', sql`${table.endsAt} > ${table.startsAt}`),
    check('entitlements_usage_limit_positive', sql`${table.usageLimit} IS NULL OR ${table.usageLimit} > 0`),
    check(
      'entitlements_used_within_limit',
      sql`${table.usedCount} >= 0 AND (${table.usageLimit} IS NULL OR ${table.usedCount} <= ${table.usageLimit})`,
    ),
    check(
      'entitlements_program_kind',
      sql`${table.programKind} IS NULL OR ${table.programKind} IN ('group_class', 'event', 'appointment')`,
    ),
    check(
      'entitlements_gym_access_unscoped',
      sql`${table.kind} = 'program_access' OR (${table.programIds} = '[]' AND ${table.programKind} IS NULL)`,
    ),
    check(
      'entitlements_occurrence_program_access',
      sql`${table.occurrenceId} IS NULL OR ${table.kind} = 'program_access'`,
    ),
  ],
)

export type EntitlementRow = typeof entitlements.$inferSelect
