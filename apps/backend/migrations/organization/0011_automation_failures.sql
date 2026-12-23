CREATE TABLE `automation_failures` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`definition_id` text NOT NULL,
	`automation_id` text NOT NULL,
	`label` text NOT NULL,
	`member_name` text NOT NULL,
	`error` text NOT NULL,
	`ran_at` text NOT NULL,
	FOREIGN KEY (`definition_id`) REFERENCES `object_definitions`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `index_automation_failures_definition` ON `automation_failures` (`definition_id`,`ran_at`);