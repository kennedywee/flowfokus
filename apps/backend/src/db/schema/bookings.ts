import { sql } from 'drizzle-orm'
import { index, integer, sqliteTable, text, unique, uniqueIndex } from 'drizzle-orm/sqlite-core'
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
    memberId: text('member_id').notNull().references(() => members.id),
    priceId: text('price_id').notNull().references(() => prices.id),
    occurrenceId: text('occurrence_id').references(() => occurrences.id),
    saleId: text('sale_id').unique().references(() => sales.id),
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
    unique('checkouts_org_idempotency_unique').on(table.organizationId, table.idempotencyKey),
    unique('checkouts_provider_reference_unique').on(table.provider, table.providerReference),
  ],
)

export const bookings = sqliteTable(
  'bookings',
  {
    id: text('id').primaryKey(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organizations.id),
    memberId: text('member_id').references(() => members.id),
    holderMemberId: text('holder_member_id').notNull().references(() => members.id),
    occurrenceId: text('occurrence_id').notNull().references(() => occurrences.id),
    entitlementId: text('entitlement_id').references(() => entitlements.id),
    checkoutId: text('checkout_id').references(() => checkouts.id),
    saleId: text('sale_id').references(() => sales.id),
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
    uniqueIndex('index_bookings_one_live_per_member')
      .on(table.occurrenceId, table.memberId)
      .where(sql`${table.cancelledAt} IS NULL AND ${table.memberId} IS NOT NULL`),
    index('index_bookings_occurrence').on(table.occurrenceId, table.cancelledAt, table.confirmedAt, table.heldUntil),
  ],
)

export const entitlementUsages = sqliteTable(
  'entitlement_usages',
  {
    id: text('id').primaryKey(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organizations.id),
    entitlementId: text('entitlement_id').notNull().references(() => entitlements.id),
    bookingId: text('booking_id').unique().references(() => bookings.id),
    usedAt: text('used_at').notNull(),
    returnedAt: text('returned_at'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    index('index_entitlement_usages_entitlement').on(table.entitlementId),
  ],
)

export type CheckoutRow = typeof checkouts.$inferSelect
export type BookingRow = typeof bookings.$inferSelect
