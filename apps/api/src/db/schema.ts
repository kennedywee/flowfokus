import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'

export const organizations = sqliteTable('organizations', {
  id: text('id').primaryKey(),
  workosId: text('workos_id'),
  name: text('name').notNull(),
  slug: text('slug').notNull(),
  timezone: text('timezone').notNull(),
  currency: text('currency').notNull(),
  published: integer('published', { mode: 'boolean' }).notNull(),
  saleNumberPrefix: text('sale_number_prefix').notNull(),
  saleNumberSuffix: text('sale_number_suffix').notNull(),
  nextSaleNumber: integer('next_sale_number').notNull(),
  workosUpdatedAt: text('workos_updated_at'),
  workosDeletedAt: text('workos_deleted_at'),
  workosSyncedAt: text('workos_synced_at'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
})

export const users = sqliteTable('users', {
  id: text('id').primaryKey(),
  workosId: text('workos_id').notNull(),
  email: text('email').notNull(),
  firstName: text('first_name'),
  lastName: text('last_name'),
  workosUpdatedAt: text('workos_updated_at'),
  workosDeletedAt: text('workos_deleted_at'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
})

export const organizationMemberships = sqliteTable('organization_memberships', {
  id: text('id').primaryKey(),
  organizationId: text('organization_id').notNull(),
  userId: text('user_id').notNull(),
  workosId: text('workos_id'),
  role: text('role').notNull(),
  status: text('status').notNull(),
  workosUpdatedAt: text('workos_updated_at'),
  workosDeletedAt: text('workos_deleted_at'),
  syncedAt: text('synced_at'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
})

export const features = sqliteTable('features', {
  id: text('id').primaryKey(),
  organizationId: text('organization_id').notNull(),
  key: text('key').notNull(),
  state: text('state').notNull(),
  enabled: integer('enabled', { mode: 'boolean' }).notNull(),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
})

export const locations = sqliteTable('locations', {
  id: text('id').primaryKey(),
  organizationId: text('organization_id').notNull(),
  name: text('name').notNull(),
  address: text('address'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
})

export const programs = sqliteTable('programs', {
  id: text('id').primaryKey(),
  organizationId: text('organization_id').notNull(),
  locationId: text('location_id').notNull(),
  name: text('name').notNull(),
  description: text('description'),
  kind: text('kind').notNull(),
  capacity: integer('capacity').notNull(),
  durationMinutes: integer('duration_minutes').notNull(),
  published: integer('published', { mode: 'boolean' }).notNull(),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
})

export const programHosts = sqliteTable('program_hosts', {
  id: text('id').primaryKey(),
  organizationId: text('organization_id').notNull(),
  programId: text('program_id').notNull(),
  organizationMembershipId: text('organization_membership_id').notNull(),
  position: integer('position').notNull(),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
})

export const occurrences = sqliteTable('occurrences', {
  id: text('id').primaryKey(),
  organizationId: text('organization_id').notNull(),
  programId: text('program_id').notNull(),
  startsAt: text('starts_at').notNull(),
  endsAt: text('ends_at').notNull(),
  capacity: integer('capacity').notNull(),
  cancelledAt: text('cancelled_at'),
  cancelReason: text('cancel_reason'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
})

export const products = sqliteTable('products', {
  id: text('id').primaryKey(),
  organizationId: text('organization_id').notNull(),
  name: text('name').notNull(),
  description: text('description'),
  kind: text('kind').notNull(),
  published: integer('published', { mode: 'boolean' }).notNull(),
  position: integer('position').notNull(),
  programId: text('program_id'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
})

export const productVariants = sqliteTable('product_variants', {
  id: text('id').primaryKey(),
  organizationId: text('organization_id').notNull(),
  productId: text('product_id').notNull(),
  name: text('name'),
  position: integer('position').notNull(),
  archivedAt: text('archived_at'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
})

export const productBenefits = sqliteTable('product_benefits', {
  id: text('id').primaryKey(),
  organizationId: text('organization_id').notNull(),
  productId: text('product_id').notNull(),
  variantId: text('variant_id').notNull(),
  locationId: text('location_id'),
  kind: text('kind').notNull(),
  name: text('name').notNull(),
  usageLimit: integer('usage_limit'),
  programIds: text('program_ids').notNull(),
  programKind: text('program_kind'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
})

export const prices = sqliteTable('prices', {
  id: text('id').primaryKey(),
  organizationId: text('organization_id').notNull(),
  productId: text('product_id').notNull(),
  variantId: text('variant_id').notNull(),
  label: text('label').notNull(),
  amountMinor: integer('amount_minor').notNull(),
  currency: text('currency').notNull(),
  durationDays: integer('duration_days'),
  available: integer('available', { mode: 'boolean' }).notNull(),
  archivedAt: text('archived_at'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
})

export const bookings = sqliteTable('bookings', {
  id: text('id').primaryKey(),
  organizationId: text('organization_id').notNull(),
  memberId: text('member_id'),
  holderMemberId: text('holder_member_id').notNull(),
  occurrenceId: text('occurrence_id').notNull(),
  entitlementId: text('entitlement_id'),
  checkoutId: text('checkout_id'),
  saleId: text('sale_id'),
  heldUntil: text('held_until'),
  confirmedAt: text('confirmed_at'),
  cancelledAt: text('cancelled_at'),
  cancelReason: text('cancel_reason'),
  attendedAt: text('attended_at'),
  guestName: text('guest_name'),
  guestEmail: text('guest_email'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
})
