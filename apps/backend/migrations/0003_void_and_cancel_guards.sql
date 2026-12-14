CREATE TRIGGER `payments_not_on_void_sale`
BEFORE INSERT ON `payments`
WHEN (SELECT s.`voided_at` FROM `sales` AS s WHERE s.`id` = NEW.`sale_id`) IS NOT NULL
BEGIN
  SELECT RAISE(ABORT, 'sale_voided');
END;
--> statement-breakpoint
CREATE TRIGGER `fulfillments_not_on_void_sale`
BEFORE INSERT ON `fulfillments`
WHEN (
    SELECT s.`voided_at` FROM `sales` AS s
    INNER JOIN `sale_line_items` AS l ON l.`sale_id` = s.`id`
    WHERE l.`id` = NEW.`sale_line_item_id`
  ) IS NOT NULL
BEGIN
  SELECT RAISE(ABORT, 'sale_voided');
END;
--> statement-breakpoint
CREATE TRIGGER `sales_void_when_clear`
BEFORE UPDATE OF `voided_at` ON `sales`
WHEN OLD.`voided_at` IS NULL AND NEW.`voided_at` IS NOT NULL
  AND (
    NEW.`paid_minor` > NEW.`refunded_minor`
    OR EXISTS (
      SELECT 1 FROM `fulfillments` AS f
      INNER JOIN `sale_line_items` AS l ON l.`id` = f.`sale_line_item_id`
      WHERE l.`sale_id` = NEW.`id`
    )
  )
BEGIN
  SELECT RAISE(ABORT, 'sale_not_voidable');
END;
--> statement-breakpoint
CREATE TRIGGER `bookings_on_open_occurrence`
BEFORE INSERT ON `bookings`
WHEN (SELECT o.`cancelled_at` FROM `occurrences` AS o WHERE o.`id` = NEW.`occurrence_id`) IS NOT NULL
BEGIN
  SELECT RAISE(ABORT, 'occurrence_unavailable');
END;
