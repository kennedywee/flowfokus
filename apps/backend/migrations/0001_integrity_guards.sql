CREATE TRIGGER `bookings_within_capacity`
BEFORE INSERT ON `bookings`
WHEN NEW.`cancelled_at` IS NULL
  AND (NEW.`confirmed_at` IS NOT NULL OR NEW.`held_until` > NEW.`created_at`)
  AND (
    SELECT count(*) FROM `bookings` AS b
    WHERE b.`organization_id` = NEW.`organization_id`
      AND b.`occurrence_id` = NEW.`occurrence_id`
      AND b.`cancelled_at` IS NULL
      AND (b.`confirmed_at` IS NOT NULL OR b.`held_until` > NEW.`created_at`)
  ) >= (
    SELECT o.`capacity` FROM `occurrences` AS o
    WHERE o.`id` = NEW.`occurrence_id` AND o.`organization_id` = NEW.`organization_id`
  )
BEGIN
  SELECT RAISE(ABORT, 'occurrence_full');
END;
--> statement-breakpoint
CREATE TRIGGER `refunds_within_payment`
BEFORE INSERT ON `refunds`
WHEN (
    SELECT coalesce(sum(r.`amount_minor`), 0) FROM `refunds` AS r
    WHERE r.`payment_id` = NEW.`payment_id`
  ) + NEW.`amount_minor` > (
    SELECT p.`amount_minor` FROM `payments` AS p
    WHERE p.`id` = NEW.`payment_id`
  )
BEGIN
  SELECT RAISE(ABORT, 'refund_exceeds_payment');
END;
