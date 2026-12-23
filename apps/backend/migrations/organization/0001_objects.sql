CREATE TABLE `object_definitions` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`name` text NOT NULL,
	`body` text,
	`asked` text DEFAULT 'never' NOT NULL,
	`program_ids` text DEFAULT '[]' NOT NULL,
	`fields` text NOT NULL,
	`archived_at` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `object_links` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`record_id` text NOT NULL,
	`target_type` text NOT NULL,
	`target_id` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`record_id`) REFERENCES `object_records`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `index_object_links_target` ON `object_links` (`target_type`,`target_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `object_links_record_target_unique` ON `object_links` (`record_id`,`target_type`,`target_id`);--> statement-breakpoint
CREATE TABLE `object_records` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`definition_id` text NOT NULL,
	`name` text NOT NULL,
	`body` text,
	`fields` text NOT NULL,
	`values` text NOT NULL,
	`recorded_by_user_id` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`definition_id`) REFERENCES `object_definitions`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `index_object_records_definition` ON `object_records` (`definition_id`);