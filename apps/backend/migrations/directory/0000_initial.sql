CREATE TABLE `features` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`key` text NOT NULL,
	`state` text DEFAULT 'off' NOT NULL,
	`enabled` integer DEFAULT false NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `features_org_key_unique` ON `features` (`organization_id`,`key`);--> statement-breakpoint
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
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `organization_memberships_workos_id_unique` ON `organization_memberships` (`workos_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `index_organization_memberships_live` ON `organization_memberships` (`organization_id`,`user_id`) WHERE "organization_memberships"."workos_deleted_at" IS NULL;--> statement-breakpoint
CREATE TABLE `organizations` (
	`id` text PRIMARY KEY NOT NULL,
	`workos_id` text,
	`name` text NOT NULL,
	`slug` text NOT NULL,
	`timezone` text DEFAULT 'UTC' NOT NULL,
	`currency` text NOT NULL,
	`published` integer DEFAULT false NOT NULL,
	`workos_updated_at` text,
	`workos_deleted_at` text,
	`workos_synced_at` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `organizations_workos_id_unique` ON `organizations` (`workos_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `organizations_slug_unique` ON `organizations` (`slug`);--> statement-breakpoint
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
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `workos_events_workos_id_unique` ON `workos_events` (`workos_id`);