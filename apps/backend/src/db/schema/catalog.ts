import { sql } from 'drizzle-orm'
import { check, foreignKey, index, integer, sqliteTable, text, unique, uniqueIndex } from 'drizzle-orm/sqlite-core'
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
    programId: text('program_id'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    unique('products_id_org_unique').on(table.id, table.organizationId),
    index('index_products_org_position').on(table.organizationId, table.position, table.name),
    foreignKey({
      columns: [table.programId, table.organizationId],
      foreignColumns: [programs.id, programs.organizationId],
      name: 'products_program_org_fk',
    }),
    check('products_kind', sql`${table.kind} IN ('membership', 'pass', 'ticket')`),
    check('products_ticket_program', sql`(${table.kind} = 'ticket') = (${table.programId} IS NOT NULL)`),
  ],
)

export const productVariants = sqliteTable(
  'product_variants',
  {
    id: text('id').primaryKey(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organizations.id),
    productId: text('product_id').notNull(),
    name: text('name'),
    position: integer('position').notNull().default(0),
    archivedAt: text('archived_at'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    unique('product_variants_id_org_unique').on(table.id, table.organizationId),
    unique('product_variants_id_product_org_unique').on(table.id, table.productId, table.organizationId),
    uniqueIndex('index_product_variants_live_name')
      .on(table.productId, sql`lower(${table.name})`)
      .where(sql`${table.archivedAt} IS NULL AND ${table.name} IS NOT NULL`),
    foreignKey({
      columns: [table.productId, table.organizationId],
      foreignColumns: [products.id, products.organizationId],
      name: 'product_variants_product_org_fk',
    }),
    check('product_variants_name_present', sql`${table.name} IS NULL OR length(trim(${table.name})) > 0`),
  ],
)

export const productBenefits = sqliteTable(
  'product_benefits',
  {
    id: text('id').primaryKey(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organizations.id),
    productId: text('product_id').notNull(),
    variantId: text('variant_id').notNull(),
    locationId: text('location_id'),
    kind: text('kind', { enum: BENEFIT_KINDS }).notNull().default('gym_access'),
    name: text('name').notNull(),
    usageLimit: integer('usage_limit'),
    programIds: text('program_ids', { mode: 'json' }).$type<string[]>().notNull().default([]),
    programKind: text('program_kind', { enum: PROGRAM_KINDS }),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.productId, table.organizationId],
      foreignColumns: [products.id, products.organizationId],
      name: 'product_benefits_product_org_fk',
    }),
    foreignKey({
      columns: [table.variantId, table.productId, table.organizationId],
      foreignColumns: [productVariants.id, productVariants.productId, productVariants.organizationId],
      name: 'product_benefits_variant_org_fk',
    }),
    foreignKey({
      columns: [table.locationId, table.organizationId],
      foreignColumns: [locations.id, locations.organizationId],
      name: 'product_benefits_location_org_fk',
    }),
    check('product_benefits_kind', sql`${table.kind} IN ('gym_access', 'program_access')`),
    check('product_benefits_usage_limit_positive', sql`${table.usageLimit} IS NULL OR ${table.usageLimit} > 0`),
    check(
      'product_benefits_program_kind',
      sql`${table.programKind} IS NULL OR ${table.programKind} IN ('group_class', 'event', 'appointment')`,
    ),
    check(
      'product_benefits_gym_access_unscoped',
      sql`${table.kind} = 'program_access' OR (${table.programIds} = '[]' AND ${table.programKind} IS NULL)`,
    ),
  ],
)

export const prices = sqliteTable(
  'prices',
  {
    id: text('id').primaryKey(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organizations.id),
    productId: text('product_id').notNull(),
    variantId: text('variant_id').notNull(),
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
    unique('prices_id_org_unique').on(table.id, table.organizationId),
    uniqueIndex('index_prices_org_idempotency')
      .on(table.organizationId, table.idempotencyKey)
      .where(sql`${table.idempotencyKey} IS NOT NULL`),
    foreignKey({
      columns: [table.productId, table.organizationId],
      foreignColumns: [products.id, products.organizationId],
      name: 'prices_product_org_fk',
    }),
    foreignKey({
      columns: [table.variantId, table.productId, table.organizationId],
      foreignColumns: [productVariants.id, productVariants.productId, productVariants.organizationId],
      name: 'prices_variant_org_fk',
    }),
    check('prices_amount_non_negative', sql`${table.amountMinor} >= 0`),
    check('prices_currency_format', sql`length(${table.currency}) = 3 AND ${table.currency} = upper(${table.currency})`),
    check('prices_duration_positive', sql`${table.durationDays} IS NULL OR ${table.durationDays} > 0`),
  ],
)

export type ProductRow = typeof products.$inferSelect
export type ProductVariantRow = typeof productVariants.$inferSelect
export type ProductBenefitRow = typeof productBenefits.$inferSelect
export type PriceRow = typeof prices.$inferSelect
