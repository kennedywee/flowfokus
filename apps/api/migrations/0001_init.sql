CREATE TABLE organizations (
  id TEXT PRIMARY KEY NOT NULL,
  workos_id TEXT UNIQUE,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  timezone TEXT NOT NULL DEFAULT 'UTC',
  currency TEXT NOT NULL CHECK (length(currency) = 3 AND currency = upper(currency)),
  published INTEGER NOT NULL DEFAULT 0 CHECK (published IN (0, 1)),
  sale_number_prefix TEXT NOT NULL DEFAULT '#',
  sale_number_suffix TEXT NOT NULL DEFAULT '',
  next_sale_number INTEGER NOT NULL DEFAULT 1001 CHECK (next_sale_number >= 1 AND next_sale_number <= 1000000000),
  workos_updated_at TEXT,
  workos_deleted_at TEXT,
  workos_synced_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE users (
  id TEXT PRIMARY KEY NOT NULL,
  workos_id TEXT NOT NULL UNIQUE,
  email TEXT NOT NULL,
  first_name TEXT,
  last_name TEXT,
  workos_updated_at TEXT,
  workos_deleted_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE organization_memberships (
  id TEXT PRIMARY KEY NOT NULL,
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  user_id TEXT NOT NULL REFERENCES users(id),
  workos_id TEXT UNIQUE,
  role TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive', 'pending')),
  workos_updated_at TEXT,
  workos_deleted_at TEXT,
  synced_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (id, organization_id)
);

CREATE UNIQUE INDEX index_organization_memberships_live
  ON organization_memberships (organization_id, user_id)
  WHERE workos_deleted_at IS NULL;

CREATE TABLE features (
  id TEXT PRIMARY KEY NOT NULL,
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  key TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'off' CHECK (state IN ('off', 'labs', 'on')),
  enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (organization_id, key),
  CHECK (state = 'labs' OR enabled = 0)
);

CREATE TABLE locations (
  id TEXT PRIMARY KEY NOT NULL,
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  name TEXT NOT NULL,
  address TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (id, organization_id),
  UNIQUE (organization_id, name)
);

CREATE TABLE members (
  id TEXT PRIMARY KEY NOT NULL,
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  user_id TEXT REFERENCES users(id),
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (id, organization_id)
);

CREATE UNIQUE INDEX index_members_org_lower_email
  ON members (organization_id, lower(email));

CREATE UNIQUE INDEX index_members_org_user
  ON members (organization_id, user_id)
  WHERE user_id IS NOT NULL;

CREATE TABLE programs (
  id TEXT PRIMARY KEY NOT NULL,
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  location_id TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT,
  kind TEXT NOT NULL CHECK (kind IN ('group_class', 'event', 'appointment')),
  capacity INTEGER NOT NULL CHECK (capacity > 0),
  duration_minutes INTEGER NOT NULL CHECK (duration_minutes > 0 AND duration_minutes <= 1440),
  published INTEGER NOT NULL DEFAULT 0 CHECK (published IN (0, 1)),
  idempotency_key TEXT,
  request_fingerprint TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (id, organization_id),
  FOREIGN KEY (location_id, organization_id) REFERENCES locations(id, organization_id)
);

CREATE UNIQUE INDEX index_programs_org_idempotency
  ON programs (organization_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE TABLE program_hosts (
  id TEXT PRIMARY KEY NOT NULL,
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  program_id TEXT NOT NULL,
  organization_membership_id TEXT NOT NULL,
  position INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (program_id, organization_membership_id),
  FOREIGN KEY (program_id, organization_id) REFERENCES programs(id, organization_id),
  FOREIGN KEY (organization_membership_id, organization_id) REFERENCES organization_memberships(id, organization_id)
);

CREATE TABLE occurrences (
  id TEXT PRIMARY KEY NOT NULL,
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  program_id TEXT NOT NULL,
  starts_at TEXT NOT NULL,
  ends_at TEXT NOT NULL,
  capacity INTEGER NOT NULL CHECK (capacity > 0),
  cancelled_at TEXT,
  cancel_reason TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (id, organization_id),
  UNIQUE (program_id, starts_at),
  CHECK (ends_at > starts_at),
  CHECK (
    (cancelled_at IS NULL AND cancel_reason IS NULL) OR
    (cancelled_at IS NOT NULL AND cancel_reason IS NOT NULL AND length(trim(cancel_reason)) > 0)
  ),
  FOREIGN KEY (program_id, organization_id) REFERENCES programs(id, organization_id)
);

CREATE INDEX index_occurrences_org_starts_at ON occurrences (organization_id, starts_at);

CREATE TABLE products (
  id TEXT PRIMARY KEY NOT NULL,
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  name TEXT NOT NULL,
  description TEXT,
  kind TEXT NOT NULL DEFAULT 'membership' CHECK (kind IN ('membership', 'pass', 'ticket')),
  published INTEGER NOT NULL DEFAULT 0 CHECK (published IN (0, 1)),
  position INTEGER NOT NULL DEFAULT 0,
  program_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (id, organization_id),
  CHECK ((kind = 'ticket') = (program_id IS NOT NULL)),
  FOREIGN KEY (program_id, organization_id) REFERENCES programs(id, organization_id)
);

CREATE INDEX index_products_org_position ON products (organization_id, position, name);

CREATE TABLE product_variants (
  id TEXT PRIMARY KEY NOT NULL,
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  product_id TEXT NOT NULL,
  name TEXT CHECK (name IS NULL OR length(trim(name)) > 0),
  position INTEGER NOT NULL DEFAULT 0,
  archived_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (id, organization_id),
  UNIQUE (id, product_id, organization_id),
  FOREIGN KEY (product_id, organization_id) REFERENCES products(id, organization_id)
);

CREATE UNIQUE INDEX index_product_variants_live_name
  ON product_variants (product_id, lower(name))
  WHERE archived_at IS NULL AND name IS NOT NULL;

CREATE TABLE product_benefits (
  id TEXT PRIMARY KEY NOT NULL,
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  product_id TEXT NOT NULL,
  variant_id TEXT NOT NULL,
  location_id TEXT,
  kind TEXT NOT NULL DEFAULT 'gym_access' CHECK (kind IN ('gym_access', 'program_access')),
  name TEXT NOT NULL,
  usage_limit INTEGER CHECK (usage_limit IS NULL OR usage_limit > 0),
  program_ids TEXT NOT NULL DEFAULT '[]',
  program_kind TEXT CHECK (program_kind IS NULL OR program_kind IN ('group_class', 'event', 'appointment')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (kind = 'program_access' OR (program_ids = '[]' AND program_kind IS NULL)),
  FOREIGN KEY (product_id, organization_id) REFERENCES products(id, organization_id),
  FOREIGN KEY (variant_id, product_id, organization_id) REFERENCES product_variants(id, product_id, organization_id),
  FOREIGN KEY (location_id, organization_id) REFERENCES locations(id, organization_id)
);

CREATE TABLE prices (
  id TEXT PRIMARY KEY NOT NULL,
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  product_id TEXT NOT NULL,
  variant_id TEXT NOT NULL,
  label TEXT NOT NULL,
  amount_minor INTEGER NOT NULL CHECK (amount_minor >= 0),
  currency TEXT NOT NULL CHECK (length(currency) = 3 AND currency = upper(currency)),
  duration_days INTEGER CHECK (duration_days IS NULL OR duration_days > 0),
  available INTEGER NOT NULL DEFAULT 1 CHECK (available IN (0, 1)),
  archived_at TEXT,
  idempotency_key TEXT,
  request_fingerprint TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (id, organization_id),
  FOREIGN KEY (product_id, organization_id) REFERENCES products(id, organization_id),
  FOREIGN KEY (variant_id, product_id, organization_id) REFERENCES product_variants(id, product_id, organization_id)
);

CREATE UNIQUE INDEX index_prices_org_idempotency
  ON prices (organization_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE TABLE sales (
  id TEXT PRIMARY KEY NOT NULL,
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  member_id TEXT NOT NULL,
  location_id TEXT,
  created_by_user_id TEXT REFERENCES users(id),
  currency TEXT NOT NULL CHECK (length(currency) = 3 AND currency = upper(currency)),
  total_minor INTEGER NOT NULL CHECK (total_minor >= 0),
  paid_minor INTEGER NOT NULL DEFAULT 0 CHECK (paid_minor >= 0 AND paid_minor <= total_minor),
  refunded_minor INTEGER NOT NULL DEFAULT 0 CHECK (refunded_minor >= 0 AND refunded_minor <= paid_minor),
  purchased_at TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  request_fingerprint TEXT NOT NULL,
  renews_line_item_id TEXT,
  voided_at TEXT,
  voided_by_user_id TEXT REFERENCES users(id),
  void_reason TEXT,
  channel TEXT NOT NULL DEFAULT 'desk' CHECK (channel IN ('desk', 'online')),
  occurrence_id TEXT,
  attendees TEXT NOT NULL DEFAULT '[]',
  number_sequence INTEGER NOT NULL CHECK (number_sequence >= 1),
  number TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (id, organization_id),
  UNIQUE (organization_id, idempotency_key),
  UNIQUE (organization_id, number),
  UNIQUE (organization_id, number_sequence),
  CHECK (
    (channel = 'desk' AND created_by_user_id IS NOT NULL AND location_id IS NOT NULL) OR
    (channel = 'online' AND created_by_user_id IS NULL)
  ),
  CHECK (
    (voided_at IS NULL AND voided_by_user_id IS NULL AND void_reason IS NULL) OR
    (voided_at IS NOT NULL AND voided_by_user_id IS NOT NULL AND void_reason IS NOT NULL AND length(trim(void_reason)) > 0)
  ),
  FOREIGN KEY (member_id, organization_id) REFERENCES members(id, organization_id),
  FOREIGN KEY (location_id, organization_id) REFERENCES locations(id, organization_id),
  FOREIGN KEY (occurrence_id, organization_id) REFERENCES occurrences(id, organization_id)
);

CREATE TABLE sale_line_items (
  id TEXT PRIMARY KEY NOT NULL,
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  sale_id TEXT NOT NULL,
  price_id TEXT NOT NULL,
  product_id TEXT NOT NULL,
  variant_id TEXT,
  product_name TEXT NOT NULL,
  variant_name TEXT,
  price_label TEXT NOT NULL,
  quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity >= 1 AND quantity <= 10),
  unit_amount_minor INTEGER NOT NULL CHECK (unit_amount_minor >= 0),
  total_minor INTEGER NOT NULL CHECK (total_minor = unit_amount_minor * quantity),
  currency TEXT NOT NULL CHECK (length(currency) = 3 AND currency = upper(currency)),
  terms TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (id, organization_id),
  FOREIGN KEY (sale_id, organization_id) REFERENCES sales(id, organization_id),
  FOREIGN KEY (price_id, organization_id) REFERENCES prices(id, organization_id),
  FOREIGN KEY (product_id, organization_id) REFERENCES products(id, organization_id)
);

CREATE TABLE payments (
  id TEXT PRIMARY KEY NOT NULL,
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  sale_id TEXT NOT NULL,
  recorded_by_user_id TEXT REFERENCES users(id),
  amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
  currency TEXT NOT NULL CHECK (length(currency) = 3 AND currency = upper(currency)),
  payment_method TEXT NOT NULL CHECK (payment_method IN ('cash', 'bank_transfer', 'online')),
  provider TEXT,
  reference TEXT,
  received_at TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  request_fingerprint TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (id, organization_id),
  UNIQUE (organization_id, idempotency_key),
  CHECK (
    (payment_method = 'online' AND provider IS NOT NULL AND recorded_by_user_id IS NULL) OR
    (payment_method <> 'online' AND provider IS NULL AND recorded_by_user_id IS NOT NULL)
  ),
  FOREIGN KEY (sale_id, organization_id) REFERENCES sales(id, organization_id)
);

CREATE TABLE refunds (
  id TEXT PRIMARY KEY NOT NULL,
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  sale_id TEXT NOT NULL,
  payment_id TEXT NOT NULL,
  recorded_by_user_id TEXT NOT NULL REFERENCES users(id),
  amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
  currency TEXT NOT NULL CHECK (length(currency) = 3 AND currency = upper(currency)),
  reason TEXT NOT NULL CHECK (length(trim(reason)) > 0),
  refunded_at TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  request_fingerprint TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (organization_id, idempotency_key),
  FOREIGN KEY (sale_id, organization_id) REFERENCES sales(id, organization_id),
  FOREIGN KEY (payment_id, organization_id) REFERENCES payments(id, organization_id)
);

CREATE TABLE memberships (
  id TEXT PRIMARY KEY NOT NULL,
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  member_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (id, organization_id),
  UNIQUE (organization_id, member_id),
  FOREIGN KEY (member_id, organization_id) REFERENCES members(id, organization_id)
);

CREATE TABLE fulfillments (
  id TEXT PRIMARY KEY NOT NULL,
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  sale_line_item_id TEXT NOT NULL UNIQUE,
  member_id TEXT NOT NULL,
  membership_id TEXT,
  fulfilled_by_user_id TEXT REFERENCES users(id),
  fulfilled_at TEXT NOT NULL,
  early_reason TEXT,
  unpaid_minor INTEGER NOT NULL DEFAULT 0,
  revoked_at TEXT,
  revoked_by_user_id TEXT REFERENCES users(id),
  revoke_reason TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (id, organization_id),
  CHECK (
    (revoked_at IS NULL AND revoked_by_user_id IS NULL AND revoke_reason IS NULL) OR
    (revoked_at IS NOT NULL AND revoked_by_user_id IS NOT NULL AND revoke_reason IS NOT NULL AND length(trim(revoke_reason)) > 0)
  ),
  CHECK (
    (unpaid_minor = 0 AND early_reason IS NULL) OR
    (unpaid_minor > 0 AND early_reason IS NOT NULL AND length(trim(early_reason)) > 0)
  ),
  FOREIGN KEY (sale_line_item_id, organization_id) REFERENCES sale_line_items(id, organization_id),
  FOREIGN KEY (member_id, organization_id) REFERENCES members(id, organization_id),
  FOREIGN KEY (membership_id, organization_id) REFERENCES memberships(id, organization_id)
);

CREATE TABLE membership_periods (
  id TEXT PRIMARY KEY NOT NULL,
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  membership_id TEXT NOT NULL,
  fulfillment_id TEXT NOT NULL UNIQUE,
  starts_at TEXT NOT NULL,
  ends_at TEXT NOT NULL,
  revoked_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (id, organization_id),
  CHECK (ends_at > starts_at),
  FOREIGN KEY (membership_id, organization_id) REFERENCES memberships(id, organization_id),
  FOREIGN KEY (fulfillment_id, organization_id) REFERENCES fulfillments(id, organization_id)
);

CREATE INDEX index_membership_periods_lookup ON membership_periods (membership_id, starts_at);

CREATE TABLE benefit_grants (
  id TEXT PRIMARY KEY NOT NULL,
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  member_id TEXT NOT NULL,
  fulfillment_id TEXT NOT NULL UNIQUE,
  membership_period_id TEXT,
  origin TEXT NOT NULL DEFAULT 'purchase' CHECK (origin = 'purchase'),
  granted_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (id, organization_id),
  FOREIGN KEY (member_id, organization_id) REFERENCES members(id, organization_id),
  FOREIGN KEY (fulfillment_id, organization_id) REFERENCES fulfillments(id, organization_id),
  FOREIGN KEY (membership_period_id, organization_id) REFERENCES membership_periods(id, organization_id)
);

CREATE TABLE entitlements (
  id TEXT PRIMARY KEY NOT NULL,
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  benefit_grant_id TEXT NOT NULL,
  member_id TEXT NOT NULL,
  location_id TEXT,
  kind TEXT NOT NULL CHECK (kind IN ('gym_access', 'program_access')),
  name TEXT NOT NULL,
  starts_at TEXT NOT NULL,
  ends_at TEXT NOT NULL,
  usage_limit INTEGER CHECK (usage_limit IS NULL OR usage_limit > 0),
  used_count INTEGER NOT NULL DEFAULT 0 CHECK (used_count >= 0 AND (usage_limit IS NULL OR used_count <= usage_limit)),
  revoked_at TEXT,
  program_ids TEXT NOT NULL DEFAULT '[]',
  program_kind TEXT CHECK (program_kind IS NULL OR program_kind IN ('group_class', 'event', 'appointment')),
  occurrence_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (id, organization_id),
  CHECK (ends_at > starts_at),
  CHECK (kind = 'program_access' OR (program_ids = '[]' AND program_kind IS NULL)),
  CHECK (occurrence_id IS NULL OR kind = 'program_access'),
  FOREIGN KEY (benefit_grant_id, organization_id) REFERENCES benefit_grants(id, organization_id),
  FOREIGN KEY (member_id, organization_id) REFERENCES members(id, organization_id),
  FOREIGN KEY (location_id, organization_id) REFERENCES locations(id, organization_id),
  FOREIGN KEY (occurrence_id, organization_id) REFERENCES occurrences(id, organization_id)
);

CREATE TABLE checkouts (
  id TEXT PRIMARY KEY NOT NULL,
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  member_id TEXT NOT NULL,
  price_id TEXT NOT NULL,
  occurrence_id TEXT,
  sale_id TEXT UNIQUE,
  amount_minor INTEGER NOT NULL CHECK (amount_minor >= 0),
  currency TEXT NOT NULL CHECK (length(currency) = 3 AND currency = upper(currency)),
  provider TEXT NOT NULL,
  provider_reference TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'paid', 'cancelled')),
  expires_at TEXT NOT NULL,
  completed_at TEXT,
  idempotency_key TEXT NOT NULL,
  request_fingerprint TEXT NOT NULL,
  quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity >= 1 AND quantity <= 10),
  attendees TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (id, organization_id),
  UNIQUE (organization_id, idempotency_key),
  UNIQUE (provider, provider_reference),
  CHECK ((status = 'paid') = (sale_id IS NOT NULL AND completed_at IS NOT NULL)),
  FOREIGN KEY (member_id, organization_id) REFERENCES members(id, organization_id),
  FOREIGN KEY (price_id, organization_id) REFERENCES prices(id, organization_id),
  FOREIGN KEY (occurrence_id, organization_id) REFERENCES occurrences(id, organization_id),
  FOREIGN KEY (sale_id, organization_id) REFERENCES sales(id, organization_id)
);

CREATE TABLE bookings (
  id TEXT PRIMARY KEY NOT NULL,
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  member_id TEXT,
  holder_member_id TEXT NOT NULL,
  occurrence_id TEXT NOT NULL,
  entitlement_id TEXT,
  checkout_id TEXT,
  sale_id TEXT,
  booked_by_user_id TEXT REFERENCES users(id),
  held_until TEXT,
  confirmed_at TEXT,
  cancelled_at TEXT,
  cancel_reason TEXT,
  cancelled_by_user_id TEXT REFERENCES users(id),
  attended_at TEXT,
  attended_by_user_id TEXT REFERENCES users(id),
  guest_name TEXT,
  guest_email TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (id, organization_id),
  CHECK (attended_at IS NULL OR (confirmed_at IS NOT NULL AND cancelled_at IS NULL)),
  CHECK (
    (cancelled_at IS NULL AND cancel_reason IS NULL) OR
    (cancelled_at IS NOT NULL AND cancel_reason IS NOT NULL AND length(trim(cancel_reason)) > 0)
  ),
  CHECK (
    (confirmed_at IS NOT NULL AND entitlement_id IS NOT NULL) OR
    (confirmed_at IS NULL AND held_until IS NOT NULL AND checkout_id IS NOT NULL)
  ),
  CHECK (
    (member_id IS NOT NULL AND guest_name IS NULL AND guest_email IS NULL) OR
    (member_id IS NULL AND guest_name IS NOT NULL AND length(trim(guest_name)) > 0)
  ),
  FOREIGN KEY (member_id, organization_id) REFERENCES members(id, organization_id),
  FOREIGN KEY (holder_member_id, organization_id) REFERENCES members(id, organization_id),
  FOREIGN KEY (occurrence_id, organization_id) REFERENCES occurrences(id, organization_id),
  FOREIGN KEY (entitlement_id, organization_id) REFERENCES entitlements(id, organization_id),
  FOREIGN KEY (checkout_id, organization_id) REFERENCES checkouts(id, organization_id),
  FOREIGN KEY (sale_id, organization_id) REFERENCES sales(id, organization_id)
);

CREATE UNIQUE INDEX index_bookings_one_live_per_member
  ON bookings (occurrence_id, member_id)
  WHERE cancelled_at IS NULL AND member_id IS NOT NULL;

CREATE INDEX index_bookings_occurrence ON bookings (occurrence_id, cancelled_at, confirmed_at, held_until);

CREATE TABLE workos_events (
  id TEXT PRIMARY KEY NOT NULL,
  workos_id TEXT NOT NULL UNIQUE,
  event_type TEXT NOT NULL,
  subject_id TEXT,
  organization_workos_id TEXT,
  occurred_at TEXT NOT NULL,
  payload TEXT NOT NULL CHECK (json_valid(payload) AND json_type(payload) = 'object'),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processed', 'ignored', 'failed')),
  outcome TEXT,
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  last_error TEXT,
  processed_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TRIGGER payments_immutable
BEFORE UPDATE ON payments
BEGIN
  SELECT RAISE(ABORT, 'payments rows are immutable');
END;

CREATE TRIGGER refunds_immutable
BEFORE UPDATE ON refunds
BEGIN
  SELECT RAISE(ABORT, 'refunds rows are immutable');
END;

CREATE TRIGGER sale_line_items_immutable
BEFORE UPDATE ON sale_line_items
BEGIN
  SELECT RAISE(ABORT, 'sale_line_items rows are immutable');
END;

CREATE TRIGGER prices_immutable_terms
BEFORE UPDATE ON prices
WHEN NEW.organization_id IS NOT OLD.organization_id
  OR NEW.product_id IS NOT OLD.product_id
  OR NEW.variant_id IS NOT OLD.variant_id
  OR NEW.amount_minor IS NOT OLD.amount_minor
  OR NEW.currency IS NOT OLD.currency
  OR NEW.duration_days IS NOT OLD.duration_days
BEGIN
  SELECT RAISE(ABORT, 'price terms are immutable; create a new price');
END;

CREATE TRIGGER workos_events_immutable
BEFORE UPDATE ON workos_events
WHEN NEW.workos_id IS NOT OLD.workos_id
  OR NEW.event_type IS NOT OLD.event_type
  OR NEW.subject_id IS NOT OLD.subject_id
  OR NEW.organization_workos_id IS NOT OLD.organization_workos_id
  OR NEW.occurred_at IS NOT OLD.occurred_at
  OR NEW.payload IS NOT OLD.payload
BEGIN
  SELECT RAISE(ABORT, 'accepted WorkOS events are immutable');
END;

CREATE TRIGGER membership_periods_no_overlap_insert
BEFORE INSERT ON membership_periods
WHEN NEW.revoked_at IS NULL
  AND EXISTS (
    SELECT 1 FROM membership_periods
    WHERE membership_id = NEW.membership_id
      AND revoked_at IS NULL
      AND starts_at < NEW.ends_at
      AND ends_at > NEW.starts_at
  )
BEGIN
  SELECT RAISE(ABORT, 'membership_periods_no_overlap');
END;

CREATE TRIGGER membership_periods_no_overlap_update
BEFORE UPDATE ON membership_periods
WHEN NEW.revoked_at IS NULL
  AND EXISTS (
    SELECT 1 FROM membership_periods
    WHERE membership_id = NEW.membership_id
      AND id <> NEW.id
      AND revoked_at IS NULL
      AND starts_at < NEW.ends_at
      AND ends_at > NEW.starts_at
  )
BEGIN
  SELECT RAISE(ABORT, 'membership_periods_no_overlap');
END;

CREATE TRIGGER bookings_capacity_guard
BEFORE INSERT ON bookings
WHEN NEW.cancelled_at IS NULL
  AND (NEW.confirmed_at IS NOT NULL OR NEW.held_until > NEW.created_at)
  AND (
    SELECT COUNT(*)
    FROM bookings
    WHERE occurrence_id = NEW.occurrence_id
      AND cancelled_at IS NULL
      AND (confirmed_at IS NOT NULL OR held_until > NEW.created_at)
  ) >= (
    SELECT capacity FROM occurrences WHERE id = NEW.occurrence_id
  )
BEGIN
  SELECT RAISE(ABORT, 'occurrence_full');
END;

CREATE TRIGGER bookings_capacity_guard_update
BEFORE UPDATE ON bookings
WHEN NEW.cancelled_at IS NULL
  AND (NEW.confirmed_at IS NOT NULL OR NEW.held_until > NEW.updated_at)
  AND (
    SELECT COUNT(*)
    FROM bookings
    WHERE occurrence_id = NEW.occurrence_id
      AND id <> NEW.id
      AND cancelled_at IS NULL
      AND (confirmed_at IS NOT NULL OR held_until > NEW.updated_at)
  ) >= (
    SELECT capacity FROM occurrences WHERE id = NEW.occurrence_id
  )
BEGIN
  SELECT RAISE(ABORT, 'occurrence_full');
END;

CREATE TRIGGER refunds_within_paid_guard
BEFORE INSERT ON refunds
WHEN (
  SELECT COALESCE(SUM(amount_minor), 0)
  FROM refunds
  WHERE payment_id = NEW.payment_id
) + NEW.amount_minor > (
  SELECT amount_minor FROM payments WHERE id = NEW.payment_id
)
BEGIN
  SELECT RAISE(ABORT, 'refund_exceeds_payment');
END;
