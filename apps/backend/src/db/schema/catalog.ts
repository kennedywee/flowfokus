import { sql } from 'drizzle-orm'
import { index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core'
import { locations, organizations } from './core.ts'
import { programs } from './programs.ts'
import { BENEFIT_KINDS, PRODUCT_KINDS, PROGRAM_KINDS } from './types.ts'

export const products = sqliteTable(
  'products',
  {
    id: text('id').primaryKey(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organizations.id),
    name: text('name').notNull(),
    description: text('description'),
    kind: text('kind', { enum: PRODUCT_KINDS }).notNull().default('membership'),
    published: integer('published', { mode: 'boolean' }).notNull().default(false),
    position: integer('position').notNull().default(0),
    programId: text('program_id').references(() => programs.id),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    index('index_products_org_position').on(table.organizationId, table.position, table.name),
  ],
)

export const productVariants = sqliteTable(
  'product_variants',
  {
    id: text('id').primaryKey(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organizations.id),
    productId: text('product_id').notNull().references(() => products.id),
    name: text('name'),
    position: integer('position').notNull().default(0),
    archivedAt: text('archived_at'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    uniqueIndex('index_product_variants_live_name')
      .on(table.productId, sql`lower(${table.name})`)
      .where(sql`${table.archivedAt} IS NULL AND ${table.name} IS NOT NULL`),
  ],
)

export const productBenefits = sqliteTable(
  'product_benefits',
  {
    id: text('id').primaryKey(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organizations.id),
    productId: text('product_id').notNull().references(() => products.id),
    variantId: text('variant_id').notNull().references(() => productVariants.id),
    locationId: text('location_id').references(() => locations.id),
    kind: text('kind', { enum: BENEFIT_KINDS }).notNull().default('gym_access'),
    name: text('name').notNull(),
    usageLimit: integer('usage_limit'),
    programIds: text('program_ids', { mode: 'json' }).$type<string[]>().notNull().default([]),
    programKind: text('program_kind', { enum: PROGRAM_KINDS }),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
)

export const prices = sqliteTable(
  'prices',
  {
    id: text('id').primaryKey(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organizations.id),
    productId: text('product_id').notNull().references(() => products.id),
    variantId: text('variant_id').notNull().references(() => productVariants.id),
    label: text('label').notNull(),
    amountMinor: integer('amount_minor').notNull(),
    currency: text('currency').notNull(),
    durationDays: integer('duration_days'),
    available: integer('available', { mode: 'boolean' }).notNull().default(true),
    archivedAt: text('archived_at'),
    idempotencyKey: text('idempotency_key'),
    requestFingerprint: text('request_fingerprint'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    uniqueIndex('index_prices_org_idempotency')
      .on(table.organizationId, table.idempotencyKey)
      .where(sql`${table.idempotencyKey} IS NOT NULL`),
  ],
)

export type ProductRow = typeof products.$inferSelect
export type ProductVariantRow = typeof productVariants.$inferSelect
export type ProductBenefitRow = typeof productBenefits.$inferSelect
export type PriceRow = typeof prices.$inferSelect
