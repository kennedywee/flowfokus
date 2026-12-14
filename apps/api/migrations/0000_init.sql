CREATE TABLE `benefit_grants` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`member_id` text NOT NULL,
	`fulfillment_id` text NOT NULL,
	`membership_period_id` text,
	`origin` text DEFAULT 'purchase' NOT NULL,
	`granted_at` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`member_id`,`organization_id`) REFERENCES `members`(`id`,`organization_id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`fulfillment_id`,`organization_id`) REFERENCES `fulfillments`(`id`,`organization_id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`membership_period_id`,`organization_id`) REFERENCES `membership_periods`(`id`,`organization_id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "benefit_grants_origin" CHECK("benefit_grants"."origin" = 'purchase')
);
--> statement-breakpoint
CREATE UNIQUE INDEX `benefit_grants_fulfillment_id_unique` ON `benefit_grants` (`fulfillment_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `benefit_grants_id_org_unique` ON `benefit_grants` (`id`,`organization_id`);--> statement-breakpoint
CREATE TABLE `bookings` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`member_id` text,
	`holder_member_id` text NOT NULL,
	`occurrence_id` text NOT NULL,
	`entitlement_id` text,
	`checkout_id` text,
	`sale_id` text,
	`booked_by_user_id` text,
	`held_until` text,
	`confirmed_at` text,
	`cancelled_at` text,
	`cancel_reason` text,
	`cancelled_by_user_id` text,
	`attended_at` text,
	`attended_by_user_id` text,
	`guest_name` text,
	`guest_email` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`booked_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`cancelled_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`attended_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`member_id`,`organization_id`) REFERENCES `members`(`id`,`organization_id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`holder_member_id`,`organization_id`) REFERENCES `members`(`id`,`organization_id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`occurrence_id`,`organization_id`) REFERENCES `occurrences`(`id`,`organization_id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`entitlement_id`,`organization_id`) REFERENCES `entitlements`(`id`,`organization_id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`checkout_id`,`organization_id`) REFERENCES `checkouts`(`id`,`organization_id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`sale_id`,`organization_id`) REFERENCES `sales`(`id`,`organization_id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "bookings_attended_confirmed" CHECK("bookings"."attended_at" IS NULL OR ("bookings"."confirmed_at" IS NOT NULL AND "bookings"."cancelled_at" IS NULL)),
	CONSTRAINT "bookings_cancel_shape" CHECK(("bookings"."cancelled_at" IS NULL AND "bookings"."cancel_reason" IS NULL) OR ("bookings"."cancelled_at" IS NOT NULL AND "bookings"."cancel_reason" IS NOT NULL AND length(trim("bookings"."cancel_reason")) > 0)),
	CONSTRAINT "bookings_confirmed_or_held" CHECK(("bookings"."confirmed_at" IS NOT NULL AND "bookings"."entitlement_id" IS NOT NULL) OR ("bookings"."confirmed_at" IS NULL AND "bookings"."held_until" IS NOT NULL AND "bookings"."checkout_id" IS NOT NULL)),
	CONSTRAINT "bookings_member_or_guest" CHECK(("bookings"."member_id" IS NOT NULL AND "bookings"."guest_name" IS NULL AND "bookings"."guest_email" IS NULL) OR ("bookings"."member_id" IS NULL AND "bookings"."guest_name" IS NOT NULL AND length(trim("bookings"."guest_name")) > 0))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `index_bookings_one_live_per_member` ON `bookings` (`occurrence_id`,`member_id`) WHERE "bookings"."cancelled_at" IS NULL AND "bookings"."member_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX `index_bookings_occurrence` ON `bookings` (`occurrence_id`,`cancelled_at`,`confirmed_at`,`held_until`);--> statement-breakpoint
CREATE UNIQUE INDEX `bookings_id_org_unique` ON `bookings` (`id`,`organization_id`);--> statement-breakpoint
CREATE TABLE `checkouts` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`member_id` text NOT NULL,
	`price_id` text NOT NULL,
	`occurrence_id` text,
	`sale_id` text,
	`amount_minor` integer NOT NULL,
	`currency` text NOT NULL,
	`provider` text NOT NULL,
	`provider_reference` text NOT NULL,
	`status` text DEFAULT 'open' NOT NULL,
	`expires_at` text NOT NULL,
	`completed_at` text,
	`idempotency_key` text NOT NULL,
	`request_fingerprint` text NOT NULL,
	`quantity` integer DEFAULT 1 NOT NULL,
	`attendees` text DEFAULT '[]' NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`member_id`,`organization_id`) REFERENCES `members`(`id`,`organization_id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`price_id`,`organization_id`) REFERENCES `prices`(`id`,`organization_id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`occurrence_id`,`organization_id`) REFERENCES `occurrences`(`id`,`organization_id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`sale_id`,`organization_id`) REFERENCES `sales`(`id`,`organization_id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "checkouts_amount_non_negative" CHECK("checkouts"."amount_minor" >= 0),
	CONSTRAINT "checkouts_currency_format" CHECK(length("checkouts"."currency") = 3 AND "checkouts"."currency" = upper("checkouts"."currency")),
	CONSTRAINT "checkouts_status" CHECK("checkouts"."status" IN ('open', 'paid', 'cancelled')),
	CONSTRAINT "checkouts_quantity_range" CHECK("checkouts"."quantity" >= 1 AND "checkouts"."quantity" <= 10),
	CONSTRAINT "checkouts_paid_shape" CHECK(("checkouts"."status" = 'paid') = ("checkouts"."sale_id" IS NOT NULL AND "checkouts"."completed_at" IS NOT NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `checkouts_sale_id_unique` ON `checkouts` (`sale_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `checkouts_id_org_unique` ON `checkouts` (`id`,`organization_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `checkouts_org_idempotency_unique` ON `checkouts` (`organization_id`,`idempotency_key`);--> statement-breakpoint
CREATE UNIQUE INDEX `checkouts_provider_reference_unique` ON `checkouts` (`provider`,`provider_reference`);--> statement-breakpoint
CREATE TABLE `entitlement_usages` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`entitlement_id` text NOT NULL,
	`booking_id` text,
	`used_at` text NOT NULL,
	`returned_at` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`entitlement_id`,`organization_id`) REFERENCES `entitlements`(`id`,`organization_id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`booking_id`,`organization_id`) REFERENCES `bookings`(`id`,`organization_id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "entitlement_usages_booking_present" CHECK("entitlement_usages"."booking_id" IS NOT NULL)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `entitlement_usages_booking_id_unique` ON `entitlement_usages` (`booking_id`);--> statement-breakpoint
CREATE INDEX `index_entitlement_usages_entitlement` ON `entitlement_usages` (`entitlement_id`);--> statement-breakpoint
CREATE TABLE `entitlements` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`benefit_grant_id` text NOT NULL,
	`member_id` text NOT NULL,
	`location_id` text,
	`kind` text NOT NULL,
	`name` text NOT NULL,
	`starts_at` text NOT NULL,
	`ends_at` text NOT NULL,
	`usage_limit` integer,
	`used_count` integer DEFAULT 0 NOT NULL,
	`revoked_at` text,
	`program_ids` text DEFAULT '[]' NOT NULL,
	`program_kind` text,
	`occurrence_id` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`benefit_grant_id`,`organization_id`) REFERENCES `benefit_grants`(`id`,`organization_id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`member_id`,`organization_id`) REFERENCES `members`(`id`,`organization_id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`location_id`,`organization_id`) REFERENCES `locations`(`id`,`organization_id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`occurrence_id`,`organization_id`) REFERENCES `occurrences`(`id`,`organization_id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "entitlements_kind" CHECK("entitlements"."kind" IN ('gym_access', 'program_access')),
	CONSTRAINT "entitlements_positive_length" CHECK("entitlements"."ends_at" > "entitlements"."starts_at"),
	CONSTRAINT "entitlements_usage_limit_positive" CHECK("entitlements"."usage_limit" IS NULL OR "entitlements"."usage_limit" > 0),
	CONSTRAINT "entitlements_used_within_limit" CHECK("entitlements"."used_count" >= 0 AND ("entitlements"."usage_limit" IS NULL OR "entitlements"."used_count" <= "entitlements"."usage_limit")),
	CONSTRAINT "entitlements_program_kind" CHECK("entitlements"."program_kind" IS NULL OR "entitlements"."program_kind" IN ('group_class', 'event', 'appointment')),
	CONSTRAINT "entitlements_gym_access_unscoped" CHECK("entitlements"."kind" = 'program_access' OR ("entitlements"."program_ids" = '[]' AND "entitlements"."program_kind" IS NULL)),
	CONSTRAINT "entitlements_occurrence_program_access" CHECK("entitlements"."occurrence_id" IS NULL OR "entitlements"."kind" = 'program_access')
);
--> statement-breakpoint
CREATE UNIQUE INDEX `entitlements_id_org_unique` ON `entitlements` (`id`,`organization_id`);--> statement-breakpoint
CREATE TABLE `features` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`key` text NOT NULL,
	`state` text DEFAULT 'off' NOT NULL,
	`enabled` integer DEFAULT false NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "features_state" CHECK("features"."state" IN ('off', 'labs', 'on')),
	CONSTRAINT "features_enabled_only_in_labs" CHECK("features"."state" = 'labs' OR "features"."enabled" = 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `features_org_key_unique` ON `features` (`organization_id`,`key`);--> statement-breakpoint
CREATE TABLE `fulfillments` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`sale_line_item_id` text NOT NULL,
	`member_id` text NOT NULL,
	`membership_id` text,
	`fulfilled_by_user_id` text,
	`fulfilled_at` text NOT NULL,
	`early_reason` text,
	`unpaid_minor` integer DEFAULT 0 NOT NULL,
	`revoked_at` text,
	`revoked_by_user_id` text,
	`revoke_reason` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`fulfilled_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`revoked_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`sale_line_item_id`,`organization_id`) REFERENCES `sale_line_items`(`id`,`organization_id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`member_id`,`organization_id`) REFERENCES `members`(`id`,`organization_id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`membership_id`,`organization_id`) REFERENCES `memberships`(`id`,`organization_id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "fulfillments_revoke_shape" CHECK(("fulfillments"."revoked_at" IS NULL AND "fulfillments"."revoked_by_user_id" IS NULL AND "fulfillments"."revoke_reason" IS NULL) OR ("fulfillments"."revoked_at" IS NOT NULL AND "fulfillments"."revoked_by_user_id" IS NOT NULL AND "fulfillments"."revoke_reason" IS NOT NULL AND length(trim("fulfillments"."revoke_reason")) > 0)),
	CONSTRAINT "fulfillments_early_reason" CHECK(("fulfillments"."unpaid_minor" = 0 AND "fulfillments"."early_reason" IS NULL) OR ("fulfillments"."unpaid_minor" > 0 AND "fulfillments"."early_reason" IS NOT NULL AND length(trim("fulfillments"."early_reason")) > 0))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `fulfillments_sale_line_item_id_unique` ON `fulfillments` (`sale_line_item_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `fulfillments_id_org_unique` ON `fulfillments` (`id`,`organization_id`);--> statement-breakpoint
CREATE TABLE `locations` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`name` text NOT NULL,
	`address` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `locations_id_org_unique` ON `locations` (`id`,`organization_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `locations_org_name_unique` ON `locations` (`organization_id`,`name`);--> statement-breakpoint
CREATE TABLE `member_link_codes` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`member_id` text NOT NULL,
	`created_by_user_id` text NOT NULL,
	`code_digest` text NOT NULL,
	`expires_at` text NOT NULL,
	`used_at` text,
	`used_by_user_id` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`created_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`used_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`member_id`,`organization_id`) REFERENCES `members`(`id`,`organization_id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "member_link_codes_use_shape" CHECK(("member_link_codes"."used_at" IS NULL) = ("member_link_codes"."used_by_user_id" IS NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `member_link_codes_code_digest_unique` ON `member_link_codes` (`code_digest`);--> statement-breakpoint
CREATE INDEX `index_member_link_codes_org_member` ON `member_link_codes` (`organization_id`,`member_id`);--> statement-breakpoint
CREATE TABLE `members` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`user_id` text,
	`name` text NOT NULL,
	`email` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `index_members_org_lower_email` ON `members` (`organization_id`,lower("email"));--> statement-breakpoint
CREATE UNIQUE INDEX `index_members_org_user` ON `members` (`organization_id`,`user_id`) WHERE "members"."user_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `members_id_org_unique` ON `members` (`id`,`organization_id`);--> statement-breakpoint
CREATE TABLE `membership_periods` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`membership_id` text NOT NULL,
	`fulfillment_id` text NOT NULL,
	`starts_at` text NOT NULL,
	`ends_at` text NOT NULL,
	`revoked_at` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`membership_id`,`organization_id`) REFERENCES `memberships`(`id`,`organization_id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`fulfillment_id`,`organization_id`) REFERENCES `fulfillments`(`id`,`organization_id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "membership_periods_positive_length" CHECK("membership_periods"."ends_at" > "membership_periods"."starts_at")
);
--> statement-breakpoint
CREATE UNIQUE INDEX `membership_periods_fulfillment_id_unique` ON `membership_periods` (`fulfillment_id`);--> statement-breakpoint
CREATE INDEX `index_membership_periods_lookup` ON `membership_periods` (`membership_id`,`starts_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `membership_periods_id_org_unique` ON `membership_periods` (`id`,`organization_id`);--> statement-breakpoint
CREATE TABLE `memberships` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`member_id` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`member_id`,`organization_id`) REFERENCES `members`(`id`,`organization_id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `memberships_id_org_unique` ON `memberships` (`id`,`organization_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `memberships_org_member_unique` ON `memberships` (`organization_id`,`member_id`);--> statement-breakpoint
CREATE TABLE `occurrences` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`program_id` text NOT NULL,
	`starts_at` text NOT NULL,
	`ends_at` text NOT NULL,
	`capacity` integer NOT NULL,
	`cancelled_at` text,
	`cancel_reason` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`program_id`,`organization_id`) REFERENCES `programs`(`id`,`organization_id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "occurrences_capacity_positive" CHECK("occurrences"."capacity" > 0),
	CONSTRAINT "occurrences_positive_length" CHECK("occurrences"."ends_at" > "occurrences"."starts_at"),
	CONSTRAINT "occurrences_cancel_shape" CHECK(("occurrences"."cancelled_at" IS NULL AND "occurrences"."cancel_reason" IS NULL) OR ("occurrences"."cancelled_at" IS NOT NULL AND "occurrences"."cancel_reason" IS NOT NULL AND length(trim("occurrences"."cancel_reason")) > 0))
);
--> statement-breakpoint
CREATE INDEX `index_occurrences_org_starts_at` ON `occurrences` (`organization_id`,`starts_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `occurrences_id_org_unique` ON `occurrences` (`id`,`organization_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `occurrences_program_starts_unique` ON `occurrences` (`program_id`,`starts_at`);--> statement-breakpoint
CREATE TABLE `organization_memberships` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`user_id` text NOT NULL,
	`workos_id` text,
	`role` text NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`workos_updated_at` text,
	`workos_deleted_at` text,
	`synced_at` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "organization_memberships_status" CHECK("organization_memberships"."status" IN ('active', 'inactive', 'pending'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `organization_memberships_workos_id_unique` ON `organization_memberships` (`workos_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `index_organization_memberships_live` ON `organization_memberships` (`organization_id`,`user_id`) WHERE "organization_memberships"."workos_deleted_at" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `organization_memberships_id_org_unique` ON `organization_memberships` (`id`,`organization_id`);--> statement-breakpoint
CREATE TABLE `organizations` (
	`id` text PRIMARY KEY NOT NULL,
	`workos_id` text,
	`name` text NOT NULL,
	`slug` text NOT NULL,
	`timezone` text DEFAULT 'UTC' NOT NULL,
	`currency` text NOT NULL,
	`published` integer DEFAULT false NOT NULL,
	`sale_number_prefix` text DEFAULT '#' NOT NULL,
	`sale_number_suffix` text DEFAULT '' NOT NULL,
	`next_sale_number` integer DEFAULT 1001 NOT NULL,
	`workos_updated_at` text,
	`workos_deleted_at` text,
	`workos_synced_at` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	CONSTRAINT "organizations_currency_format" CHECK(length("organizations"."currency") = 3 AND "organizations"."currency" = upper("organizations"."currency")),
	CONSTRAINT "organizations_next_sale_number_range" CHECK("organizations"."next_sale_number" >= 1 AND "organizations"."next_sale_number" <= 1000000000)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `organizations_workos_id_unique` ON `organizations` (`workos_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `organizations_slug_unique` ON `organizations` (`slug`);--> statement-breakpoint
CREATE TABLE `payments` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`sale_id` text NOT NULL,
	`recorded_by_user_id` text,
	`amount_minor` integer NOT NULL,
	`currency` text NOT NULL,
	`payment_method` text NOT NULL,
	`provider` text,
	`reference` text,
	`received_at` text NOT NULL,
	`idempotency_key` text NOT NULL,
	`request_fingerprint` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`recorded_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`sale_id`,`organization_id`) REFERENCES `sales`(`id`,`organization_id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "payments_amount_positive" CHECK("payments"."amount_minor" > 0),
	CONSTRAINT "payments_currency_format" CHECK(length("payments"."currency") = 3 AND "payments"."currency" = upper("payments"."currency")),
	CONSTRAINT "payments_method" CHECK("payments"."payment_method" IN ('cash', 'bank_transfer', 'online')),
	CONSTRAINT "payments_source_shape" CHECK(("payments"."payment_method" = 'online' AND "payments"."provider" IS NOT NULL AND "payments"."recorded_by_user_id" IS NULL) OR ("payments"."payment_method" <> 'online' AND "payments"."provider" IS NULL AND "payments"."recorded_by_user_id" IS NOT NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `payments_id_org_unique` ON `payments` (`id`,`organization_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `payments_org_idempotency_unique` ON `payments` (`organization_id`,`idempotency_key`);--> statement-breakpoint
CREATE TABLE `prices` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`product_id` text NOT NULL,
	`variant_id` text NOT NULL,
	`label` text NOT NULL,
	`amount_minor` integer NOT NULL,
	`currency` text NOT NULL,
	`duration_days` integer,
	`available` integer DEFAULT true NOT NULL,
	`archived_at` text,
	`idempotency_key` text,
	`request_fingerprint` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`product_id`,`organization_id`) REFERENCES `products`(`id`,`organization_id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`variant_id`,`product_id`,`organization_id`) REFERENCES `product_variants`(`id`,`product_id`,`organization_id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "prices_amount_non_negative" CHECK("prices"."amount_minor" >= 0),
	CONSTRAINT "prices_currency_format" CHECK(length("prices"."currency") = 3 AND "prices"."currency" = upper("prices"."currency")),
	CONSTRAINT "prices_duration_positive" CHECK("prices"."duration_days" IS NULL OR "prices"."duration_days" > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `index_prices_org_idempotency` ON `prices` (`organization_id`,`idempotency_key`) WHERE "prices"."idempotency_key" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `prices_id_org_unique` ON `prices` (`id`,`organization_id`);--> statement-breakpoint
CREATE TABLE `product_benefits` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`product_id` text NOT NULL,
	`variant_id` text NOT NULL,
	`location_id` text,
	`kind` text DEFAULT 'gym_access' NOT NULL,
	`name` text NOT NULL,
	`usage_limit` integer,
	`program_ids` text DEFAULT '[]' NOT NULL,
	`program_kind` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`product_id`,`organization_id`) REFERENCES `products`(`id`,`organization_id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`variant_id`,`product_id`,`organization_id`) REFERENCES `product_variants`(`id`,`product_id`,`organization_id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`location_id`,`organization_id`) REFERENCES `locations`(`id`,`organization_id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "product_benefits_kind" CHECK("product_benefits"."kind" IN ('gym_access', 'program_access')),
	CONSTRAINT "product_benefits_usage_limit_positive" CHECK("product_benefits"."usage_limit" IS NULL OR "product_benefits"."usage_limit" > 0),
	CONSTRAINT "product_benefits_program_kind" CHECK("product_benefits"."program_kind" IS NULL OR "product_benefits"."program_kind" IN ('group_class', 'event', 'appointment')),
	CONSTRAINT "product_benefits_gym_access_unscoped" CHECK("product_benefits"."kind" = 'program_access' OR ("product_benefits"."program_ids" = '[]' AND "product_benefits"."program_kind" IS NULL))
);
--> statement-breakpoint
CREATE TABLE `product_variants` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`product_id` text NOT NULL,
	`name` text,
	`position` integer DEFAULT 0 NOT NULL,
	`archived_at` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`product_id`,`organization_id`) REFERENCES `products`(`id`,`organization_id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "product_variants_name_present" CHECK("product_variants"."name" IS NULL OR length(trim("product_variants"."name")) > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `index_product_variants_live_name` ON `product_variants` (`product_id`,lower("name")) WHERE "product_variants"."archived_at" IS NULL AND "product_variants"."name" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `product_variants_id_org_unique` ON `product_variants` (`id`,`organization_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `product_variants_id_product_org_unique` ON `product_variants` (`id`,`product_id`,`organization_id`);--> statement-breakpoint
CREATE TABLE `products` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`name` text NOT NULL,
	`description` text,
	`kind` text DEFAULT 'membership' NOT NULL,
	`published` integer DEFAULT false NOT NULL,
	`position` integer DEFAULT 0 NOT NULL,
	`program_id` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`program_id`,`organization_id`) REFERENCES `programs`(`id`,`organization_id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "products_kind" CHECK("products"."kind" IN ('membership', 'pass', 'ticket')),
	CONSTRAINT "products_ticket_program" CHECK(("products"."kind" = 'ticket') = ("products"."program_id" IS NOT NULL))
);
--> statement-breakpoint
CREATE INDEX `index_products_org_position` ON `products` (`organization_id`,`position`,`name`);--> statement-breakpoint
CREATE UNIQUE INDEX `products_id_org_unique` ON `products` (`id`,`organization_id`);--> statement-breakpoint
CREATE TABLE `program_hosts` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`program_id` text NOT NULL,
	`organization_membership_id` text NOT NULL,
	`position` integer DEFAULT 0 NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`program_id`,`organization_id`) REFERENCES `programs`(`id`,`organization_id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`organization_membership_id`,`organization_id`) REFERENCES `organization_memberships`(`id`,`organization_id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `program_hosts_program_membership_unique` ON `program_hosts` (`program_id`,`organization_membership_id`);--> statement-breakpoint
CREATE TABLE `programs` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`location_id` text NOT NULL,
	`name` text NOT NULL,
	`description` text,
	`kind` text NOT NULL,
	`capacity` integer NOT NULL,
	`duration_minutes` integer NOT NULL,
	`published` integer DEFAULT false NOT NULL,
	`idempotency_key` text,
	`request_fingerprint` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`location_id`,`organization_id`) REFERENCES `locations`(`id`,`organization_id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "programs_kind" CHECK("programs"."kind" IN ('group_class', 'event', 'appointment')),
	CONSTRAINT "programs_capacity_positive" CHECK("programs"."capacity" > 0),
	CONSTRAINT "programs_duration_range" CHECK("programs"."duration_minutes" > 0 AND "programs"."duration_minutes" <= 1440)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `index_programs_org_idempotency` ON `programs` (`organization_id`,`idempotency_key`) WHERE "programs"."idempotency_key" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `programs_id_org_unique` ON `programs` (`id`,`organization_id`);--> statement-breakpoint
CREATE TABLE `refunds` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`sale_id` text NOT NULL,
	`payment_id` text NOT NULL,
	`recorded_by_user_id` text NOT NULL,
	`amount_minor` integer NOT NULL,
	`currency` text NOT NULL,
	`reason` text NOT NULL,
	`refunded_at` text NOT NULL,
	`idempotency_key` text NOT NULL,
	`request_fingerprint` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`recorded_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`sale_id`,`organization_id`) REFERENCES `sales`(`id`,`organization_id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`payment_id`,`organization_id`) REFERENCES `payments`(`id`,`organization_id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "refunds_amount_positive" CHECK("refunds"."amount_minor" > 0),
	CONSTRAINT "refunds_currency_format" CHECK(length("refunds"."currency") = 3 AND "refunds"."currency" = upper("refunds"."currency")),
	CONSTRAINT "refunds_reason_present" CHECK(length(trim("refunds"."reason")) > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `refunds_org_idempotency_unique` ON `refunds` (`organization_id`,`idempotency_key`);--> statement-breakpoint
CREATE TABLE `sale_line_items` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`sale_id` text NOT NULL,
	`price_id` text NOT NULL,
	`product_id` text NOT NULL,
	`variant_id` text,
	`product_name` text NOT NULL,
	`variant_name` text,
	`price_label` text NOT NULL,
	`quantity` integer DEFAULT 1 NOT NULL,
	`unit_amount_minor` integer NOT NULL,
	`total_minor` integer NOT NULL,
	`currency` text NOT NULL,
	`terms` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`sale_id`,`organization_id`) REFERENCES `sales`(`id`,`organization_id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`price_id`,`organization_id`) REFERENCES `prices`(`id`,`organization_id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`product_id`,`organization_id`) REFERENCES `products`(`id`,`organization_id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "sale_line_items_quantity_range" CHECK("sale_line_items"."quantity" >= 1 AND "sale_line_items"."quantity" <= 10),
	CONSTRAINT "sale_line_items_total" CHECK("sale_line_items"."unit_amount_minor" >= 0 AND "sale_line_items"."total_minor" = "sale_line_items"."unit_amount_minor" * "sale_line_items"."quantity"),
	CONSTRAINT "sale_line_items_currency" CHECK(length("sale_line_items"."currency") = 3 AND "sale_line_items"."currency" = upper("sale_line_items"."currency"))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `sale_line_items_id_org_unique` ON `sale_line_items` (`id`,`organization_id`);--> statement-breakpoint
CREATE TABLE `sales` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`member_id` text NOT NULL,
	`location_id` text,
	`created_by_user_id` text,
	`currency` text NOT NULL,
	`total_minor` integer NOT NULL,
	`paid_minor` integer DEFAULT 0 NOT NULL,
	`refunded_minor` integer DEFAULT 0 NOT NULL,
	`purchased_at` text NOT NULL,
	`idempotency_key` text NOT NULL,
	`request_fingerprint` text NOT NULL,
	`renews_line_item_id` text,
	`voided_at` text,
	`voided_by_user_id` text,
	`void_reason` text,
	`channel` text DEFAULT 'desk' NOT NULL,
	`occurrence_id` text,
	`attendees` text DEFAULT '[]' NOT NULL,
	`number_sequence` integer NOT NULL,
	`number` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`created_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`voided_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`member_id`,`organization_id`) REFERENCES `members`(`id`,`organization_id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`location_id`,`organization_id`) REFERENCES `locations`(`id`,`organization_id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`occurrence_id`,`organization_id`) REFERENCES `occurrences`(`id`,`organization_id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "sales_currency_format" CHECK(length("sales"."currency") = 3 AND "sales"."currency" = upper("sales"."currency")),
	CONSTRAINT "sales_total_non_negative" CHECK("sales"."total_minor" >= 0),
	CONSTRAINT "sales_paid_within_total" CHECK("sales"."paid_minor" >= 0 AND "sales"."paid_minor" <= "sales"."total_minor"),
	CONSTRAINT "sales_refunded_within_paid" CHECK("sales"."refunded_minor" >= 0 AND "sales"."refunded_minor" <= "sales"."paid_minor"),
	CONSTRAINT "sales_number_sequence_positive" CHECK("sales"."number_sequence" >= 1),
	CONSTRAINT "sales_channel" CHECK("sales"."channel" IN ('desk', 'online')),
	CONSTRAINT "sales_channel_shape" CHECK(("sales"."channel" = 'desk' AND "sales"."created_by_user_id" IS NOT NULL AND "sales"."location_id" IS NOT NULL) OR ("sales"."channel" = 'online' AND "sales"."created_by_user_id" IS NULL)),
	CONSTRAINT "sales_void_shape" CHECK(("sales"."voided_at" IS NULL AND "sales"."voided_by_user_id" IS NULL AND "sales"."void_reason" IS NULL) OR ("sales"."voided_at" IS NOT NULL AND "sales"."voided_by_user_id" IS NOT NULL AND "sales"."void_reason" IS NOT NULL AND length(trim("sales"."void_reason")) > 0))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `sales_id_org_unique` ON `sales` (`id`,`organization_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `sales_org_idempotency_unique` ON `sales` (`organization_id`,`idempotency_key`);--> statement-breakpoint
CREATE UNIQUE INDEX `sales_org_number_unique` ON `sales` (`organization_id`,`number`);--> statement-breakpoint
CREATE UNIQUE INDEX `sales_org_sequence_unique` ON `sales` (`organization_id`,`number_sequence`);--> statement-breakpoint
CREATE TABLE `users` (
	`id` text PRIMARY KEY NOT NULL,
	`workos_id` text NOT NULL,
	`email` text NOT NULL,
	`first_name` text,
	`last_name` text,
	`workos_updated_at` text,
	`workos_deleted_at` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `users_workos_id_unique` ON `users` (`workos_id`);--> statement-breakpoint
CREATE TABLE `workos_events` (
	`id` text PRIMARY KEY NOT NULL,
	`workos_id` text NOT NULL,
	`event_type` text NOT NULL,
	`subject_id` text,
	`organization_workos_id` text,
	`occurred_at` text NOT NULL,
	`payload` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`outcome` text,
	`attempts` integer DEFAULT 0 NOT NULL,
	`last_error` text,
	`processed_at` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	CONSTRAINT "workos_events_status" CHECK("workos_events"."status" IN ('pending', 'processed', 'ignored', 'failed')),
	CONSTRAINT "workos_events_attempts_non_negative" CHECK("workos_events"."attempts" >= 0),
	CONSTRAINT "workos_events_payload_object" CHECK(json_valid("workos_events"."payload") AND json_type("workos_events"."payload") = 'object')
);
--> statement-breakpoint
CREATE UNIQUE INDEX `workos_events_workos_id_unique` ON `workos_events` (`workos_id`);