CREATE TABLE `automation_runs` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`definition_id` text NOT NULL,
	`record_id` text NOT NULL,
	`automation_id` text NOT NULL,
	`label` text NOT NULL,
	`due_on` text,
	`error` text,
	`ran_at` text NOT NULL,
	FOREIGN KEY (`definition_id`) REFERENCES `object_definitions`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`record_id`) REFERENCES `object_records`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `index_automation_runs_definition` ON `automation_runs` (`definition_id`,`ran_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `automation_runs_due_unique` ON `automation_runs` (`record_id`,`automation_id`,`due_on`);--> statement-breakpoint
ALTER TABLE `object_definitions` ADD `automations` text DEFAULT '[]' NOT NULL;