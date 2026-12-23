CREATE TABLE `host_hours` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`host_id` text NOT NULL,
	`location_id` text NOT NULL,
	`weekday` integer NOT NULL,
	`starts_at` text NOT NULL,
	`ends_at` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`location_id`) REFERENCES `locations`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `index_host_hours_host` ON `host_hours` (`organization_id`,`host_id`);--> statement-breakpoint
CREATE TABLE `host_time_off` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`host_id` text NOT NULL,
	`starts_at` text NOT NULL,
	`ends_at` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `index_host_time_off_host` ON `host_time_off` (`organization_id`,`host_id`,`ends_at`);--> statement-breakpoint
DROP INDEX `occurrences_program_starts_unique`;--> statement-breakpoint
ALTER TABLE `occurrences` ADD `host_id` text;--> statement-breakpoint
CREATE UNIQUE INDEX `index_occurrences_one_per_start` ON `occurrences` (`program_id`,`starts_at`) WHERE "occurrences"."host_id" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `index_occurrences_one_live_per_host` ON `occurrences` (`host_id`,`starts_at`) WHERE "occurrences"."host_id" IS NOT NULL AND "occurrences"."cancelled_at" IS NULL;