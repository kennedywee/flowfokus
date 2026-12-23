ALTER TABLE `members` ADD `sign_in_blocked_at` text;--> statement-breakpoint
-- A used code without a sign-in means that staff unlinked the member. That person must stay out.
UPDATE `members` SET `sign_in_blocked_at` = `updated_at` WHERE `user_id` IS NULL AND EXISTS (
	SELECT 1 FROM `member_link_codes` WHERE `member_link_codes`.`organization_id` = `members`.`organization_id`
	AND `member_link_codes`.`member_id` = `members`.`id` AND `member_link_codes`.`used_at` IS NOT NULL
);
