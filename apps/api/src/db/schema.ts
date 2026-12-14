import { sql } from 'drizzle-orm'
import { check, foreignKey, index, integer, sqliteTable, text, unique, uniqueIndex } from 'drizzle-orm/sqlite-core'

export const MEMBERSHIP_STATUSES = ['active', 'inactive', 'pending'] as const
export const FEATURE_STATES = ['off', 'labs', 'on'] as const
export const PROGRAM_KINDS = ['group_class', 'event', 'appointment'] as const
export const PRODUCT_KINDS = ['membership', 'pass', 'ticket'] as const
export const BENEFIT_KINDS = ['gym_access', 'program_access'] as const
export const SALE_CHANNELS = ['desk', 'online'] as const
export const PAYMENT_METHODS = ['cash', 'bank_transfer', 'online'] as const
export const BENEFIT_GRANT_ORIGINS = ['purchase'] as const
export const CHECKOUT_STATUSES = ['open', 'paid', 'cancelled'] as const
export const WORKOS_EVENT_STATUSES = ['pending', 'processed', 'ignored', 'failed'] as const

export type ProgramKind = (typeof PROGRAM_KINDS)[number]
export type ProductKind = (typeof PRODUCT_KINDS)[number]
export type BenefitKind = (typeof BENEFIT_KINDS)[number]

export interface StoredBenefitTerm {
  kind: BenefitKind
  name: string
  usage_limit: number | null
  location_id: string | null
  program_ids: string[]
  program_kind: ProgramKind | null
}

export interface StoredLineTerms {
  kind: ProductKind
  duration_days: number | null
  benefits: StoredBenefitTerm[]
}

export interface StoredAttendee {
  member_id?: string | null
  guest_name?: string | null
  guest_email?: string | null
}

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
    check('organizations_currency_format', sql`length(${table.currency}) = 3 AND ${table.currency} = upper(${table.currency})`),
    check('organizations_next_sale_number_range', sql`${table.nextSaleNumber} >= 1 AND ${table.nextSaleNumber} <= 1000000000`),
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
    check('sale_line_items_total', sql`${table.unitAmountMinor} >= 0 AND ${table.totalMinor} = ${table.unitAmountMinor} * ${table.quantity}`),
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
    check('payments_currency_format', sql`length(${table.currency}) = 3 AND ${table.currency} = upper(${table.currency})`),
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
    check('refunds_currency_format', sql`length(${table.currency}) = 3 AND ${table.currency} = upper(${table.currency})`),
    check('refunds_reason_present', sql`length(trim(${table.reason})) > 0`),
  ],
)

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
    check('entitlements_used_within_limit', sql`${table.usedCount} >= 0 AND (${table.usageLimit} IS NULL OR ${table.usedCount} <= ${table.usageLimit})`),
    check(
      'entitlements_program_kind',
      sql`${table.programKind} IS NULL OR ${table.programKind} IN ('group_class', 'event', 'appointment')`,
    ),
    check(
      'entitlements_gym_access_unscoped',
      sql`${table.kind} = 'program_access' OR (${table.programIds} = '[]' AND ${table.programKind} IS NULL)`,
    ),
    check('entitlements_occurrence_program_access', sql`${table.occurrenceId} IS NULL OR ${table.kind} = 'program_access'`),
  ],
)

export const checkouts = sqliteTable(
  'checkouts',
  {
    id: text('id').primaryKey(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organizations.id),
    memberId: text('member_id').notNull(),
    priceId: text('price_id').notNull(),
    occurrenceId: text('occurrence_id'),
    saleId: text('sale_id').unique(),
    amountMinor: integer('amount_minor').notNull(),
    currency: text('currency').notNull(),
    provider: text('provider').notNull(),
    providerReference: text('provider_reference').notNull(),
    status: text('status', { enum: CHECKOUT_STATUSES }).notNull().default('open'),
    expiresAt: text('expires_at').notNull(),
    completedAt: text('completed_at'),
    idempotencyKey: text('idempotency_key').notNull(),
    requestFingerprint: text('request_fingerprint').notNull(),
    quantity: integer('quantity').notNull().default(1),
    attendees: text('attendees', { mode: 'json' }).$type<StoredAttendee[]>().notNull().default([]),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    unique('checkouts_id_org_unique').on(table.id, table.organizationId),
    unique('checkouts_org_idempotency_unique').on(table.organizationId, table.idempotencyKey),
    unique('checkouts_provider_reference_unique').on(table.provider, table.providerReference),
    foreignKey({
      columns: [table.memberId, table.organizationId],
      foreignColumns: [members.id, members.organizationId],
      name: 'checkouts_member_org_fk',
    }),
    foreignKey({
      columns: [table.priceId, table.organizationId],
      foreignColumns: [prices.id, prices.organizationId],
      name: 'checkouts_price_org_fk',
    }),
    foreignKey({
      columns: [table.occurrenceId, table.organizationId],
      foreignColumns: [occurrences.id, occurrences.organizationId],
      name: 'checkouts_occurrence_org_fk',
    }),
    foreignKey({
      columns: [table.saleId, table.organizationId],
      foreignColumns: [sales.id, sales.organizationId],
      name: 'checkouts_sale_org_fk',
    }),
    check('checkouts_amount_non_negative', sql`${table.amountMinor} >= 0`),
    check('checkouts_currency_format', sql`length(${table.currency}) = 3 AND ${table.currency} = upper(${table.currency})`),
    check('checkouts_status', sql`${table.status} IN ('open', 'paid', 'cancelled')`),
    check('checkouts_quantity_range', sql`${table.quantity} >= 1 AND ${table.quantity} <= 10`),
    check('checkouts_paid_shape', sql`(${table.status} = 'paid') = (${table.saleId} IS NOT NULL AND ${table.completedAt} IS NOT NULL)`),
  ],
)

export const bookings = sqliteTable(
  'bookings',
  {
    id: text('id').primaryKey(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organizations.id),
    memberId: text('member_id'),
    holderMemberId: text('holder_member_id').notNull(),
    occurrenceId: text('occurrence_id').notNull(),
    entitlementId: text('entitlement_id'),
    checkoutId: text('checkout_id'),
    saleId: text('sale_id'),
    bookedByUserId: text('booked_by_user_id').references(() => users.id),
    heldUntil: text('held_until'),
    confirmedAt: text('confirmed_at'),
    cancelledAt: text('cancelled_at'),
    cancelReason: text('cancel_reason'),
    cancelledByUserId: text('cancelled_by_user_id').references(() => users.id),
    attendedAt: text('attended_at'),
    attendedByUserId: text('attended_by_user_id').references(() => users.id),
    guestName: text('guest_name'),
    guestEmail: text('guest_email'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    unique('bookings_id_org_unique').on(table.id, table.organizationId),
    uniqueIndex('index_bookings_one_live_per_member')
      .on(table.occurrenceId, table.memberId)
      .where(sql`${table.cancelledAt} IS NULL AND ${table.memberId} IS NOT NULL`),
    index('index_bookings_occurrence').on(table.occurrenceId, table.cancelledAt, table.confirmedAt, table.heldUntil),
    foreignKey({
      columns: [table.memberId, table.organizationId],
      foreignColumns: [members.id, members.organizationId],
      name: 'bookings_member_org_fk',
    }),
    foreignKey({
      columns: [table.holderMemberId, table.organizationId],
      foreignColumns: [members.id, members.organizationId],
      name: 'bookings_holder_org_fk',
    }),
    foreignKey({
      columns: [table.occurrenceId, table.organizationId],
      foreignColumns: [occurrences.id, occurrences.organizationId],
      name: 'bookings_occurrence_org_fk',
    }),
    foreignKey({
      columns: [table.entitlementId, table.organizationId],
      foreignColumns: [entitlements.id, entitlements.organizationId],
      name: 'bookings_entitlement_org_fk',
    }),
    foreignKey({
      columns: [table.checkoutId, table.organizationId],
      foreignColumns: [checkouts.id, checkouts.organizationId],
      name: 'bookings_checkout_org_fk',
    }),
    foreignKey({
      columns: [table.saleId, table.organizationId],
      foreignColumns: [sales.id, sales.organizationId],
      name: 'bookings_sale_org_fk',
    }),
    check('bookings_attended_confirmed', sql`${table.attendedAt} IS NULL OR (${table.confirmedAt} IS NOT NULL AND ${table.cancelledAt} IS NULL)`),
    check(
      'bookings_cancel_shape',
      sql`(${table.cancelledAt} IS NULL AND ${table.cancelReason} IS NULL) OR (${table.cancelledAt} IS NOT NULL AND ${table.cancelReason} IS NOT NULL AND length(trim(${table.cancelReason})) > 0)`,
    ),
    check(
      'bookings_confirmed_or_held',
      sql`(${table.confirmedAt} IS NOT NULL AND ${table.entitlementId} IS NOT NULL) OR (${table.confirmedAt} IS NULL AND ${table.heldUntil} IS NOT NULL AND ${table.checkoutId} IS NOT NULL)`,
    ),
    check(
      'bookings_member_or_guest',
      sql`(${table.memberId} IS NOT NULL AND ${table.guestName} IS NULL AND ${table.guestEmail} IS NULL) OR (${table.memberId} IS NULL AND ${table.guestName} IS NOT NULL AND length(trim(${table.guestName})) > 0)`,
    ),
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

export const entitlementUsages = sqliteTable(
  'entitlement_usages',
  {
    id: text('id').primaryKey(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organizations.id),
    entitlementId: text('entitlement_id').notNull(),
    bookingId: text('booking_id').unique(),
    usedAt: text('used_at').notNull(),
    returnedAt: text('returned_at'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    index('index_entitlement_usages_entitlement').on(table.entitlementId),
    foreignKey({
      columns: [table.entitlementId, table.organizationId],
      foreignColumns: [entitlements.id, entitlements.organizationId],
      name: 'entitlement_usages_entitlement_org_fk',
    }),
    foreignKey({
      columns: [table.bookingId, table.organizationId],
      foreignColumns: [bookings.id, bookings.organizationId],
      name: 'entitlement_usages_booking_org_fk',
    }),
    check('entitlement_usages_booking_present', sql`${table.bookingId} IS NOT NULL`),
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
    check('workos_events_payload_object', sql`json_valid(${table.payload}) AND json_type(${table.payload}) = 'object'`),
  ],
)

export type OrganizationRow = typeof organizations.$inferSelect
export type UserRow = typeof users.$inferSelect
export type MemberRow = typeof members.$inferSelect
export type ProgramRow = typeof programs.$inferSelect
export type OccurrenceRow = typeof occurrences.$inferSelect
export type ProductRow = typeof products.$inferSelect
export type ProductVariantRow = typeof productVariants.$inferSelect
export type ProductBenefitRow = typeof productBenefits.$inferSelect
export type PriceRow = typeof prices.$inferSelect
export type SaleRow = typeof sales.$inferSelect
export type SaleLineItemRow = typeof saleLineItems.$inferSelect
export type EntitlementRow = typeof entitlements.$inferSelect
export type CheckoutRow = typeof checkouts.$inferSelect
export type BookingRow = typeof bookings.$inferSelect
