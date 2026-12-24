import { sql } from 'drizzle-orm'
import { index, integer, sqliteTable, text, unique, uniqueIndex } from 'drizzle-orm/sqlite-core'

export const saleNumbering = sqliteTable('sale_numbering', {
  organizationId: text('organization_id').primaryKey(),
  prefix: text('prefix').notNull().default('#'),
  suffix: text('suffix').notNull().default(''),
  nextNumber: integer('next_number').notNull().default(1001),
  updatedAt: text('updated_at').notNull(),
})

export const locations = sqliteTable(
  'locations',
  {
    id: text('id').primaryKey(),
    organizationId: text('organization_id').notNull(),
    name: text('name').notNull(),
    address: text('address'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    unique('locations_org_name_unique').on(table.organizationId, table.name),
  ],
)

export const members = sqliteTable(
  'members',
  {
    id: text('id').primaryKey(),
    organizationId: text('organization_id').notNull(),
    userId: text('user_id'),
    name: text('name').notNull(),
    email: text('email').notNull(),
    signInBlockedAt: text('sign_in_blocked_at'),
    birthday: text('birthday'),
    marketingOptOutAt: text('marketing_opt_out_at'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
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
    organizationId: text('organization_id').notNull(),
    memberId: text('member_id').notNull().references(() => members.id),
    createdByUserId: text('created_by_user_id').notNull(),
    codeDigest: text('code_digest').notNull().unique(),
    expiresAt: text('expires_at').notNull(),
    usedAt: text('used_at'),
    usedByUserId: text('used_by_user_id'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    index('index_member_link_codes_org_member').on(table.organizationId, table.memberId),
  ],
)

export type MemberRow = typeof members.$inferSelect
