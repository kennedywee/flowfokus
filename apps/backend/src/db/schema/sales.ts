import { integer, sqliteTable, text, unique, type AnySQLiteColumn } from 'drizzle-orm/sqlite-core'
import { prices, products, productVariants } from './catalog.ts'
import { locations, members, organizations, users } from './core.ts'
import { occurrences } from './programs.ts'
import { PAYMENT_METHODS, SALE_CHANNELS, type StoredAttendee, type StoredLineTerms } from './types.ts'

export const sales = sqliteTable(
  'sales',
  {
    id: text('id').primaryKey(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organizations.id),
    memberId: text('member_id').notNull().references(() => members.id),
    locationId: text('location_id').references(() => locations.id),
    createdByUserId: text('created_by_user_id').references(() => users.id),
    currency: text('currency').notNull(),
    totalMinor: integer('total_minor').notNull(),
    paidMinor: integer('paid_minor').notNull().default(0),
    refundedMinor: integer('refunded_minor').notNull().default(0),
    purchasedAt: text('purchased_at').notNull(),
    idempotencyKey: text('idempotency_key').notNull(),
    requestFingerprint: text('request_fingerprint').notNull(),
    renewsLineItemId: text('renews_line_item_id').references((): AnySQLiteColumn => saleLineItems.id),
    voidedAt: text('voided_at'),
    voidedByUserId: text('voided_by_user_id').references(() => users.id),
    voidReason: text('void_reason'),
    channel: text('channel', { enum: SALE_CHANNELS }).notNull().default('desk'),
    occurrenceId: text('occurrence_id').references(() => occurrences.id),
    attendees: text('attendees', { mode: 'json' }).$type<StoredAttendee[]>().notNull().default([]),
    numberSequence: integer('number_sequence').notNull(),
    number: text('number').notNull(),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    unique('sales_org_idempotency_unique').on(table.organizationId, table.idempotencyKey),
    unique('sales_org_number_unique').on(table.organizationId, table.number),
    unique('sales_org_sequence_unique').on(table.organizationId, table.numberSequence),
  ],
)

export const saleLineItems = sqliteTable(
  'sale_line_items',
  {
    id: text('id').primaryKey(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organizations.id),
    saleId: text('sale_id').notNull().references(() => sales.id),
    priceId: text('price_id').notNull().references(() => prices.id),
    productId: text('product_id').notNull().references(() => products.id),
    variantId: text('variant_id').references(() => productVariants.id),
    productName: text('product_name').notNull(),
    variantName: text('variant_name'),
    priceLabel: text('price_label').notNull(),
    quantity: integer('quantity').notNull().default(1),
    unitAmountMinor: integer('unit_amount_minor').notNull(),
    totalMinor: integer('total_minor').notNull(),
    currency: text('currency').notNull(),
    terms: text('terms', { mode: 'json' }).$type<StoredLineTerms>().notNull(),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
)

export const payments = sqliteTable(
  'payments',
  {
    id: text('id').primaryKey(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organizations.id),
    saleId: text('sale_id').notNull().references(() => sales.id),
    recordedByUserId: text('recorded_by_user_id').references(() => users.id),
    amountMinor: integer('amount_minor').notNull(),
    currency: text('currency').notNull(),
    paymentMethod: text('payment_method', { enum: PAYMENT_METHODS }).notNull(),
    provider: text('provider'),
    reference: text('reference'),
    receivedAt: text('received_at').notNull(),
    idempotencyKey: text('idempotency_key').notNull(),
    requestFingerprint: text('request_fingerprint').notNull(),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    unique('payments_org_idempotency_unique').on(table.organizationId, table.idempotencyKey),
  ],
)

export const refunds = sqliteTable(
  'refunds',
  {
    id: text('id').primaryKey(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organizations.id),
    saleId: text('sale_id').notNull().references(() => sales.id),
    paymentId: text('payment_id').notNull().references(() => payments.id),
    recordedByUserId: text('recorded_by_user_id')
      .notNull()
      .references(() => users.id),
    amountMinor: integer('amount_minor').notNull(),
    currency: text('currency').notNull(),
    reason: text('reason').notNull(),
    refundedAt: text('refunded_at').notNull(),
    idempotencyKey: text('idempotency_key').notNull(),
    requestFingerprint: text('request_fingerprint').notNull(),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    unique('refunds_org_idempotency_unique').on(table.organizationId, table.idempotencyKey),
  ],
)

export type SaleRow = typeof sales.$inferSelect
export type SaleLineItemRow = typeof saleLineItems.$inferSelect
