import { index, integer, sqliteTable, text, unique } from 'drizzle-orm/sqlite-core'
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
    memberId: text('member_id').notNull().references(() => members.id),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    unique('memberships_org_member_unique').on(table.organizationId, table.memberId),
  ],
)

export const fulfillments = sqliteTable(
  'fulfillments',
  {
    id: text('id').primaryKey(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organizations.id),
    saleLineItemId: text('sale_line_item_id').notNull().unique().references(() => saleLineItems.id),
    memberId: text('member_id').notNull().references(() => members.id),
    membershipId: text('membership_id').references(() => memberships.id),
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
)

export const membershipPeriods = sqliteTable(
  'membership_periods',
  {
    id: text('id').primaryKey(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organizations.id),
    membershipId: text('membership_id').notNull().references(() => memberships.id),
    fulfillmentId: text('fulfillment_id').notNull().unique().references(() => fulfillments.id),
    startsAt: text('starts_at').notNull(),
    endsAt: text('ends_at').notNull(),
    revokedAt: text('revoked_at'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    index('index_membership_periods_lookup').on(table.membershipId, table.startsAt),
  ],
)

export const benefitGrants = sqliteTable(
  'benefit_grants',
  {
    id: text('id').primaryKey(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organizations.id),
    memberId: text('member_id').notNull().references(() => members.id),
    fulfillmentId: text('fulfillment_id').notNull().unique().references(() => fulfillments.id),
    membershipPeriodId: text('membership_period_id').references(() => membershipPeriods.id),
    origin: text('origin', { enum: BENEFIT_GRANT_ORIGINS }).notNull().default('purchase'),
    grantedAt: text('granted_at').notNull(),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
)

export const entitlements = sqliteTable(
  'entitlements',
  {
    id: text('id').primaryKey(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organizations.id),
    benefitGrantId: text('benefit_grant_id').notNull().references(() => benefitGrants.id),
    memberId: text('member_id').notNull().references(() => members.id),
    locationId: text('location_id').references(() => locations.id),
    kind: text('kind', { enum: BENEFIT_KINDS }).notNull(),
    name: text('name').notNull(),
    startsAt: text('starts_at').notNull(),
    endsAt: text('ends_at').notNull(),
    usageLimit: integer('usage_limit'),
    usedCount: integer('used_count').notNull().default(0),
    revokedAt: text('revoked_at'),
    programIds: text('program_ids', { mode: 'json' }).$type<string[]>().notNull().default([]),
    programKind: text('program_kind', { enum: PROGRAM_KINDS }),
    occurrenceId: text('occurrence_id').references(() => occurrences.id),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
)

export type EntitlementRow = typeof entitlements.$inferSelect
