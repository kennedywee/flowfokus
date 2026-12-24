CREATE TABLE `automations` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`app_id` text,
	`metaobject_id` text,
	`key` text,
	`position` integer DEFAULT 0 NOT NULL,
	`name` text NOT NULL,
	`trigger` text,
	`revision` integer DEFAULT 1 NOT NULL,
	`enabled_at` text,
	`archived_at` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`app_id`) REFERENCES `apps`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`metaobject_id`) REFERENCES `metaobject_definitions`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `index_automations_trigger` ON `automations` (`trigger`);--> statement-breakpoint
CREATE UNIQUE INDEX `automations_metaobject_key_unique` ON `automations` (`metaobject_id`,`key`);--> statement-breakpoint
CREATE TABLE `automation_versions` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`automation_id` text NOT NULL,
	`number` integer NOT NULL,
	`status` text NOT NULL,
	`graph` text NOT NULL,
	`created_by_user_id` text,
	`published_at` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`automation_id`) REFERENCES `automations`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `index_automation_versions_draft` ON `automation_versions` (`automation_id`) WHERE "automation_versions"."status" = 'draft';--> statement-breakpoint
CREATE UNIQUE INDEX `index_automation_versions_live` ON `automation_versions` (`automation_id`) WHERE "automation_versions"."status" = 'live';--> statement-breakpoint
CREATE UNIQUE INDEX `automation_versions_number_unique` ON `automation_versions` (`automation_id`,`number`);--> statement-breakpoint
INSERT INTO `automations` (`id`, `organization_id`, `app_id`, `metaobject_id`, `key`, `position`, `name`, `trigger`, `enabled_at`, `archived_at`, `created_at`, `updated_at`)
SELECT
	lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-a' || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6))),
	d.`organization_id`, d.`app_id`, d.`id`, json_extract(a.`value`, '$.id'), a.`key`, json_extract(a.`value`, '$.id'),
	CASE WHEN json_extract(a.`value`, '$.start.kind') IN ('date', 'added', 'changed') THEN 'entry.' ELSE '' END || json_extract(a.`value`, '$.start.kind'),
	d.`updated_at`, d.`archived_at`, d.`updated_at`, d.`updated_at`
FROM `metaobject_definitions` d, json_each(d.`automations`) a
WHERE d.`app_id` IS NOT NULL;--> statement-breakpoint
INSERT INTO `automation_versions` (`id`, `organization_id`, `automation_id`, `number`, `status`, `graph`, `published_at`, `created_at`, `updated_at`)
SELECT
	lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-a' || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6))),
	n.`organization_id`, n.`id`, 1, 'live',
	json_object(
		'nodes', json_array(
			json_object('id', 'start', 'kind', 'trigger', 'settings', json_set(json_remove(json_extract(a.`value`, '$.start'), '$.kind'), '$.type', n.`trigger`)),
			CASE WHEN json_extract(a.`value`, '$.action') IS NULL
				THEN json_object('id', 'step', 'kind', 'add_entry', 'settings', json_object('adds', json(json_extract(a.`value`, '$.adds'))))
				ELSE json_object('id', 'step', 'kind', 'run_action', 'settings', json_patch('{}', json_object('action', json_extract(a.`value`, '$.action'), 'match', json_extract(a.`value`, '$.match'))))
			END
		),
		'edges', json_array(json_object('from', 'start', 'to', 'step'))
	),
	n.`created_at`, n.`created_at`, n.`created_at`
FROM `automations` n
JOIN `metaobject_definitions` d ON d.`id` = n.`metaobject_id`
JOIN json_each(d.`automations`) a ON json_extract(a.`value`, '$.id') = n.`key`;--> statement-breakpoint
INSERT INTO `automations` (`id`, `organization_id`, `app_id`, `metaobject_id`, `key`, `name`, `archived_at`, `created_at`, `updated_at`)
SELECT
	lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-a' || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6))),
	d.`organization_id`, d.`app_id`, d.`id`, r.`automation_id`, r.`automation_id`, max(r.`ran_at`), min(r.`ran_at`), max(r.`ran_at`)
FROM `automation_runs` r
JOIN `metaobject_definitions` d ON d.`id` = r.`definition_id`
WHERE NOT EXISTS (SELECT 1 FROM `automations` n WHERE n.`metaobject_id` = r.`definition_id` AND n.`key` = r.`automation_id`)
GROUP BY d.`id`, r.`automation_id`;--> statement-breakpoint
INSERT INTO `automation_versions` (`id`, `organization_id`, `automation_id`, `number`, `status`, `graph`, `created_at`, `updated_at`)
SELECT
	lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-a' || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6))),
	n.`organization_id`, n.`id`, 1, 'past', '{"nodes":[],"edges":[]}', n.`created_at`, n.`created_at`
FROM `automations` n
WHERE NOT EXISTS (SELECT 1 FROM `automation_versions` v WHERE v.`automation_id` = n.`id`);--> statement-breakpoint
CREATE TABLE `old_automation_runs` AS SELECT * FROM `automation_runs`;--> statement-breakpoint
DROP TABLE `automation_runs`;--> statement-breakpoint
CREATE TABLE `automation_runs` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`automation_id` text NOT NULL,
	`version_id` text NOT NULL,
	`member_id` text,
	`subject_id` text NOT NULL,
	`entry_id` text,
	`run_key` text NOT NULL,
	`due_on` text,
	`name` text NOT NULL,
	`facts` text DEFAULT '{}' NOT NULL,
	`status` text NOT NULL,
	`error` text,
	`created_at` text NOT NULL,
	`finished_at` text,
	FOREIGN KEY (`automation_id`) REFERENCES `automations`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`version_id`) REFERENCES `automation_versions`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`member_id`) REFERENCES `members`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`entry_id`) REFERENCES `metaobject_entries`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `index_automation_runs_recent` ON `automation_runs` (`automation_id`,`created_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `automation_runs_key_unique` ON `automation_runs` (`automation_id`,`subject_id`,`run_key`);--> statement-breakpoint
INSERT INTO `automation_runs` (`id`, `organization_id`, `automation_id`, `version_id`, `subject_id`, `entry_id`, `run_key`, `due_on`, `name`, `status`, `error`, `created_at`, `finished_at`)
SELECT r.`id`, r.`organization_id`, n.`id`, v.`id`, r.`entry_id`, r.`entry_id`, coalesce(r.`due_on`, r.`id`), r.`due_on`, r.`label`,
	CASE WHEN r.`error` IS NULL THEN 'done' ELSE 'failed' END, r.`error`, r.`ran_at`, r.`ran_at`
FROM `old_automation_runs` r
JOIN `automations` n ON n.`metaobject_id` = r.`definition_id` AND n.`key` = r.`automation_id`
JOIN `automation_versions` v ON v.`automation_id` = n.`id`;--> statement-breakpoint
DROP TABLE `old_automation_runs`;--> statement-breakpoint
DROP TABLE `automation_failures`;--> statement-breakpoint
ALTER TABLE `metaobject_definitions` DROP COLUMN `automations`;
