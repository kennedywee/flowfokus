ALTER TABLE `apps` ADD `purpose` text DEFAULT 'app' NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `index_apps_business` ON `apps` (`organization_id`) WHERE "apps"."purpose" = 'business';