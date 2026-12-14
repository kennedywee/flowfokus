import { sql } from 'drizzle-orm'
import { check, foreignKey, integer, sqliteTable, text, unique } from 'drizzle-orm/sqlite-core'
import { prices, products } from './catalog.ts'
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
    memberId: text('member_id').notNull(),
    locationId: text('location_id'),
    createdByUserId: text('created_by_user_id').references(() => users.id),
    currency: text('currency').notNull(),
    totalMinor: integer('total_minor').notNull(),
    paidMinor: integer('paid_minor').notNull().default(0),
    refundedMinor: integer('refunded_minor').notNull().default(0),
    purchasedAt: text('purchased_at').notNull(),
    idempotencyKey: text('idempotency_key').notNull(),
    requestFingerprint: text('request_fingerprint').notNull(),
    renewsLineItemId: text('renews_line_item_id'),
    voidedAt: text('voided_at'),
    voidedByUserId: text('voided_by_user_id').references(() => users.id),
    voidReason: text('void_reason'),
    channel: text('channel', { enum: SALE_CHANNELS }).notNull().default('desk'),
    occurrenceId: text('occurrence_id'),
    attendees: text('attendees', { mode: 'json' }).$type<StoredAttendee[]>().notNull().default([]),
    numberSequence: integer('number_sequence').notNull(),
    number: text('number').notNull(),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    unique('sales_id_org_unique').on(table.id, table.organizationId),
    unique('sales_org_idempotency_unique').on(table.organizationId, table.idempotencyKey),
    unique('sales_org_number_unique').on(table.organizationId, table.number),
    unique('sales_org_sequence_unique').on(table.organizationId, table.numberSequence),
    foreignKey({
      columns: [table.memberId, table.organizationId],
      foreignColumns: [members.id, members.organizationId],
      name: 'sales_member_org_fk',
    }),
    foreignKey({
      columns: [table.locationId, table.organizationId],
      foreignColumns: [locations.id, locations.organizationId],
      name: 'sales_location_org_fk',
    }),
    foreignKey({
      columns: [table.occurrenceId, table.organizationId],
      foreignColumns: [occurrences.id, occurrences.organizationId],
      name: 'sales_occurrence_org_fk',
    }),
    check('sales_currency_format', sql`length(${table.currency}) = 3 AND ${table.currency} = upper(${table.currency})`),
    check('sales_total_non_negative', sql`${table.totalMinor} >= 0`),
    check('sales_paid_within_total', sql`${table.paidMinor} >= 0 AND ${table.paidMinor} <= ${table.totalMinor}`),
    check('sales_refunded_within_paid', sql`${table.refundedMinor} >= 0 AND ${table.refundedMinor} <= ${table.paidMinor}`),
    check('sales_number_sequence_positive', sql`${table.numberSequence} >= 1`),
    check('sales_channel', sql`${table.channel} IN ('desk', 'online')`),
    check(
      'sales_channel_shape',
      sql`(${table.channel} = 'desk' AND ${table.createdByUserId} IS NOT NULL AND ${table.locationId} IS NOT NULL) OR (${table.channel} = 'online' AND ${table.createdByUserId} IS NULL)`,
    ),
    check(
      'sales_void_shape',
      sql`(${table.voidedAt} IS NULL AND ${table.voidedByUserId} IS NULL AND ${table.voidReason} IS NULL) OR (${table.voidedAt} IS NOT NULL AND ${table.voidedByUserId} IS NOT NULL AND ${table.voidReason} IS NOT NULL AND length(trim(${table.voidReason})) > 0)`,
    ),
  ],
)

export const saleLineItems = sqliteTable(
  'sale_line_items',
  {
    id: text('id').primaryKey(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organizations.id),
    saleId: text('sale_id').notNull(),
    priceId: text('price_id').notNull(),
    productId: text('product_id').notNull(),
    variantId: text('variant_id'),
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
  (table) => [
    unique('sale_line_items_id_org_unique').on(table.id, table.organizationId),
    foreignKey({
      columns: [table.saleId, table.organizationId],
      foreignColumns: [sales.id, sales.organizationId],
      name: 'sale_line_items_sale_org_fk',
    }),
    foreignKey({
      columns: [table.priceId, table.organizationId],
      foreignColumns: [prices.id, prices.organizationId],
      name: 'sale_line_items_price_org_fk',
    }),
    foreignKey({
      columns: [table.productId, table.organizationId],
      foreignColumns: [products.id, products.organizationId],
      name: 'sale_line_items_product_org_fk',
    }),
    check('sale_line_items_quantity_range', sql`${table.quantity} >= 1 AND ${table.quantity} <= 10`),
    check(
      'sale_line_items_total',
      sql`${table.unitAmountMinor} >= 0 AND ${table.totalMinor} = ${table.unitAmountMinor} * ${table.quantity}`,
    ),
    check('sale_line_items_currency', sql`length(${table.currency}) = 3 AND ${table.currency} = upper(${table.currency})`),
  ],
)

export const payments = sqliteTable(
  'payments',
  {
    id: text('id').primaryKey(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organizations.id),
    saleId: text('sale_id').notNull(),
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
    unique('payments_id_org_unique').on(table.id, table.organizationId),
    unique('payments_org_idempotency_unique').on(table.organizationId, table.idempotencyKey),
    foreignKey({
      columns: [table.saleId, table.organizationId],
      foreignColumns: [sales.id, sales.organizationId],
      name: 'payments_sale_org_fk',
    }),
    check('payments_amount_positive', sql`${table.amountMinor} > 0`),
    check(
      'payments_currency_format',
      sql`length(${table.currency}) = 3 AND ${table.currency} = upper(${table.currency})`,
    ),
    check('payments_method', sql`${table.paymentMethod} IN ('cash', 'bank_transfer', 'online')`),
    check(
      'payments_source_shape',
      sql`(${table.paymentMethod} = 'online' AND ${table.provider} IS NOT NULL AND ${table.recordedByUserId} IS NULL) OR (${table.paymentMethod} <> 'online' AND ${table.provider} IS NULL AND ${table.recordedByUserId} IS NOT NULL)`,
    ),
  ],
)

export const refunds = sqliteTable(
  'refunds',
  {
    id: text('id').primaryKey(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organizations.id),
    saleId: text('sale_id').notNull(),
    paymentId: text('payment_id').notNull(),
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
    foreignKey({
      columns: [table.saleId, table.organizationId],
      foreignColumns: [sales.id, sales.organizationId],
      name: 'refunds_sale_org_fk',
    }),
    foreignKey({
      columns: [table.paymentId, table.organizationId],
      foreignColumns: [payments.id, payments.organizationId],
      name: 'refunds_payment_org_fk',
    }),
    check('refunds_amount_positive', sql`${table.amountMinor} > 0`),
    check(
      'refunds_currency_format',
      sql`length(${table.currency}) = 3 AND ${table.currency} = upper(${table.currency})`,
    ),
    check('refunds_reason_present', sql`length(trim(${table.reason})) > 0`),
  ],
)

export type SaleRow = typeof sales.$inferSelect
export type SaleLineItemRow = typeof saleLineItems.$inferSelect
