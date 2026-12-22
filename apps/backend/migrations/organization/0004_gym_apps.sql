CREATE TABLE `gym_app_versions` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`app_id` text NOT NULL,
	`number` integer NOT NULL,
	`status` text NOT NULL,
	`source` text NOT NULL,
	`manifest` text NOT NULL,
	`restored_from` integer,
	`created_by_user_id` text NOT NULL,
	`applied_by_user_id` text,
	`applied_at` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`app_id`) REFERENCES `gym_apps`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `index_gym_app_versions_draft` ON `gym_app_versions` (`app_id`) WHERE "gym_app_versions"."status" = 'draft';--> statement-breakpoint
CREATE UNIQUE INDEX `index_gym_app_versions_live` ON `gym_app_versions` (`app_id`) WHERE "gym_app_versions"."status" = 'live';--> statement-breakpoint
CREATE INDEX `index_gym_app_versions_org` ON `gym_app_versions` (`organization_id`,`status`);--> statement-breakpoint
CREATE UNIQUE INDEX `gym_app_versions_app_number_unique` ON `gym_app_versions` (`app_id`,`number`);--> statement-breakpoint
CREATE TABLE `gym_apps` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`slug` text NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	`archived_at` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `gym_apps_org_slug_unique` ON `gym_apps` (`organization_id`,`slug`);--> statement-breakpoint
ALTER TABLE `object_definitions` ADD `app_id` text REFERENCES gym_apps(id);