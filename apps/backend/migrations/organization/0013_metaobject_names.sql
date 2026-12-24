ALTER TABLE `object_definitions` RENAME TO `metaobject_definitions`;--> statement-breakpoint
ALTER TABLE `object_records` RENAME TO `metaobject_entries`;--> statement-breakpoint
ALTER TABLE `object_links` RENAME TO `metaobject_links`;--> statement-breakpoint
ALTER TABLE `metaobject_definitions` RENAME COLUMN `purpose` TO `kind`;--> statement-breakpoint
ALTER TABLE `metaobject_links` RENAME COLUMN `record_id` TO `entry_id`;--> statement-breakpoint
ALTER TABLE `automation_runs` RENAME COLUMN `record_id` TO `entry_id`;--> statement-breakpoint
UPDATE `metaobject_definitions` SET `kind` = 'custom' WHERE `kind` = 'object';--> statement-breakpoint
UPDATE `metaobject_definitions` SET `kind` = 'custom_fields' WHERE `kind` = 'screen';--> statement-breakpoint
UPDATE `events` SET `payload` = json_remove(json_set(`payload`, '$.metaobject_id', json_extract(`payload`, '$.object_id'), '$.metaobject_type', json_extract(`payload`, '$.object_type')), '$.object_id', '$.object_type') WHERE json_extract(`payload`, '$.object_id') IS NOT NULL;--> statement-breakpoint
DROP INDEX `object_definitions_org_type_unique`;--> statement-breakpoint
CREATE UNIQUE INDEX `metaobject_definitions_org_type_unique` ON `metaobject_definitions` (`organization_id`,`type`);--> statement-breakpoint
DROP INDEX `index_object_records_definition`;--> statement-breakpoint
CREATE INDEX `index_metaobject_entries_definition` ON `metaobject_entries` (`definition_id`);--> statement-breakpoint
DROP INDEX `object_records_definition_handle_unique`;--> statement-breakpoint
CREATE UNIQUE INDEX `metaobject_entries_definition_handle_unique` ON `metaobject_entries` (`definition_id`,`handle`);--> statement-breakpoint
DROP INDEX `index_object_links_target`;--> statement-breakpoint
CREATE INDEX `index_metaobject_links_target` ON `metaobject_links` (`target_type`,`target_id`);--> statement-breakpoint
DROP INDEX `object_links_record_target_unique`;--> statement-breakpoint
CREATE UNIQUE INDEX `metaobject_links_entry_target_unique` ON `metaobject_links` (`entry_id`,`target_type`,`target_id`);
