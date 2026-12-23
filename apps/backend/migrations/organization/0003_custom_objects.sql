ALTER TABLE `object_definitions` ADD `purpose` text DEFAULT 'form' NOT NULL;--> statement-breakpoint
ALTER TABLE `object_definitions` ADD `type` text DEFAULT '' NOT NULL;--> statement-breakpoint
UPDATE `object_definitions` SET `type` = 'form-' || `id`;--> statement-breakpoint
CREATE UNIQUE INDEX `object_definitions_org_type_unique` ON `object_definitions` (`organization_id`,`type`);--> statement-breakpoint
ALTER TABLE `object_records` ADD `handle` text;--> statement-breakpoint
ALTER TABLE `object_records` ADD `archived_at` text;--> statement-breakpoint
ALTER TABLE `object_records` ADD `updated_at` text;--> statement-breakpoint
CREATE UNIQUE INDEX `object_records_definition_handle_unique` ON `object_records` (`definition_id`,`handle`);