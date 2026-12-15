CREATE TRIGGER `sale_line_items_variant_in_product`
BEFORE INSERT ON `sale_line_items`
WHEN NEW.`variant_id` IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM `product_variants` AS v
    WHERE v.`id` = NEW.`variant_id`
      AND v.`product_id` = NEW.`product_id`
      AND v.`organization_id` = NEW.`organization_id`
  )
BEGIN
  SELECT RAISE(ABORT, 'FOREIGN KEY constraint failed');
END;
--> statement-breakpoint
CREATE TRIGGER `sales_renews_line_item_in_organization`
BEFORE INSERT ON `sales`
WHEN NEW.`renews_line_item_id` IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM `sale_line_items` AS l
    WHERE l.`id` = NEW.`renews_line_item_id`
      AND l.`organization_id` = NEW.`organization_id`
  )
BEGIN
  SELECT RAISE(ABORT, 'FOREIGN KEY constraint failed');
END;
--> statement-breakpoint
CREATE TRIGGER `sales_renews_line_item_in_organization_on_update`
BEFORE UPDATE OF `renews_line_item_id`, `organization_id` ON `sales`
WHEN NEW.`renews_line_item_id` IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM `sale_line_items` AS l
    WHERE l.`id` = NEW.`renews_line_item_id`
      AND l.`organization_id` = NEW.`organization_id`
  )
BEGIN
  SELECT RAISE(ABORT, 'FOREIGN KEY constraint failed');
END;
--> statement-breakpoint
CREATE TRIGGER `payments_immutable`
BEFORE UPDATE ON `payments`
BEGIN
  SELECT RAISE(ABORT, 'record_immutable');
END;
--> statement-breakpoint
CREATE TRIGGER `refunds_immutable`
BEFORE UPDATE ON `refunds`
BEGIN
  SELECT RAISE(ABORT, 'record_immutable');
END;
--> statement-breakpoint
CREATE TRIGGER `sale_line_items_immutable`
BEFORE UPDATE ON `sale_line_items`
BEGIN
  SELECT RAISE(ABORT, 'record_immutable');
END;
--> statement-breakpoint
CREATE TRIGGER `membership_periods_no_overlap_on_update`
BEFORE UPDATE OF `membership_id`, `starts_at`, `ends_at`, `revoked_at` ON `membership_periods`
WHEN NEW.`revoked_at` IS NULL
  AND EXISTS (
    SELECT 1 FROM `membership_periods` AS p
    WHERE p.`membership_id` = NEW.`membership_id`
      AND p.`id` <> NEW.`id`
      AND p.`revoked_at` IS NULL
      AND p.`starts_at` < NEW.`ends_at`
      AND p.`ends_at` > NEW.`starts_at`
  )
BEGIN
  SELECT RAISE(ABORT, 'membership_period_overlap');
END;
