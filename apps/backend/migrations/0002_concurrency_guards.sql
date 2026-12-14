CREATE TRIGGER `membership_periods_no_overlap`
BEFORE INSERT ON `membership_periods`
WHEN NEW.`revoked_at` IS NULL
  AND EXISTS (
    SELECT 1 FROM `membership_periods` AS p
    WHERE p.`membership_id` = NEW.`membership_id`
      AND p.`revoked_at` IS NULL
      AND p.`starts_at` < NEW.`ends_at`
      AND p.`ends_at` > NEW.`starts_at`
  )
BEGIN
  SELECT RAISE(ABORT, 'membership_period_overlap');
END;
--> statement-breakpoint
CREATE TRIGGER `member_link_codes_single_use`
BEFORE UPDATE OF `used_at` ON `member_link_codes`
WHEN OLD.`used_at` IS NOT NULL AND NEW.`used_at` IS NOT NULL
BEGIN
  SELECT RAISE(ABORT, 'link_code_used');
END;
--> statement-breakpoint
CREATE TRIGGER `members_link_once`
BEFORE UPDATE OF `user_id` ON `members`
WHEN OLD.`user_id` IS NOT NULL AND NEW.`user_id` IS NOT NULL AND OLD.`user_id` <> NEW.`user_id`
BEGIN
  SELECT RAISE(ABORT, 'member_already_linked');
END;
