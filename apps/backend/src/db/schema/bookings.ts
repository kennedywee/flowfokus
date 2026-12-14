import { sql } from 'drizzle-orm'
import { check, foreignKey, index, integer, sqliteTable, text, unique, uniqueIndex } from 'drizzle-orm/sqlite-core'
import { entitlements } from './access.ts'
import { prices } from './catalog.ts'
import { members, organizations, users } from './core.ts'
import { occurrences } from './programs.ts'
import { sales } from './sales.ts'
import { CHECKOUT_STATUSES, type StoredAttendee } from './types.ts'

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
    check(
      'checkouts_currency_format',
      sql`length(${table.currency}) = 3 AND ${table.currency} = upper(${table.currency})`,
    ),
    check('checkouts_status', sql`${table.status} IN ('open', 'paid', 'cancelled')`),
    check('checkouts_quantity_range', sql`${table.quantity} >= 1 AND ${table.quantity} <= 10`),
    check(
      'checkouts_paid_shape',
      sql`(${table.status} = 'paid') = (${table.saleId} IS NOT NULL AND ${table.completedAt} IS NOT NULL)`,
    ),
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
    check(
      'bookings_attended_confirmed',
      sql`${table.attendedAt} IS NULL OR (${table.confirmedAt} IS NOT NULL AND ${table.cancelledAt} IS NULL)`,
    ),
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

export type CheckoutRow = typeof checkouts.$inferSelect
export type BookingRow = typeof bookings.$inferSelect
