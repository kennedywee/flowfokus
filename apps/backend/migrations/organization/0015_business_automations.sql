CREATE TABLE `automation_run_steps` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`run_id` text NOT NULL,
	`node_id` text NOT NULL,
	`position` integer NOT NULL,
	`kind` text NOT NULL,
	`status` text NOT NULL,
	`reason` text,
	`output` text DEFAULT '{}' NOT NULL,
	`continues_at` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`run_id`) REFERENCES `automation_runs`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `automation_run_steps_node_unique` ON `automation_run_steps` (`run_id`,`node_id`);--> statement-breakpoint
ALTER TABLE `members` ADD `birthday` text;--> statement-breakpoint
ALTER TABLE `members` ADD `marketing_opt_out_at` text;