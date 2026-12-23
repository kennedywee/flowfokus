ALTER TABLE `gym_app_versions` RENAME TO `app_versions`;--> statement-breakpoint
ALTER TABLE `gym_apps` RENAME TO `apps`;--> statement-breakpoint
DROP INDEX `index_gym_app_versions_draft`;--> statement-breakpoint
DROP INDEX `index_gym_app_versions_live`;--> statement-breakpoint
DROP INDEX `index_gym_app_versions_org`;--> statement-breakpoint
DROP INDEX `gym_app_versions_app_number_unique`;--> statement-breakpoint
DROP INDEX `gym_apps_org_slug_unique`;--> statement-breakpoint
CREATE UNIQUE INDEX `index_app_versions_draft` ON `app_versions` (`app_id`) WHERE "app_versions"."status" = 'draft';--> statement-breakpoint
CREATE UNIQUE INDEX `index_app_versions_live` ON `app_versions` (`app_id`) WHERE "app_versions"."status" = 'live';--> statement-breakpoint
CREATE INDEX `index_app_versions_org` ON `app_versions` (`organization_id`,`status`);--> statement-breakpoint
CREATE UNIQUE INDEX `app_versions_app_number_unique` ON `app_versions` (`app_id`,`number`);--> statement-breakpoint
CREATE UNIQUE INDEX `apps_org_slug_unique` ON `apps` (`organization_id`,`slug`);