# This file is auto-generated from the current state of the database. Instead
# of editing this file, please use the migrations feature of Active Record to
# incrementally modify your database, and then regenerate this schema definition.
#
# This file is the source Rails uses to define your schema when running `bin/rails
# db:schema:load`. When creating a new database, `bin/rails db:schema:load` tends to
# be faster and is potentially less error prone than running all of your
# migrations from scratch. Old migrations may fail to apply correctly if those
# migrations use external dependencies or application code.
#
# It's strongly recommended that you check this file into your version control system.

ActiveRecord::Schema[8.1].define(version: 2026_12_09_000001) do
  # These are extensions that must be enabled in order to support this database
  enable_extension "btree_gist"
  enable_extension "pg_catalog.plpgsql"

  create_table "benefit_grants", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.uuid "organization_id", null: false
    t.uuid "member_id", null: false
    t.uuid "fulfillment_id", null: false
    t.uuid "membership_period_id"
    t.string "origin", default: "purchase", null: false
    t.datetime "granted_at", null: false
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["fulfillment_id"], name: "index_benefit_grants_on_fulfillment_id", unique: true
    t.index ["id", "organization_id"], name: "index_benefit_grants_on_id_and_organization_id", unique: true
    t.index ["member_id"], name: "index_benefit_grants_on_member_id"
    t.check_constraint "origin::text = 'purchase'::text", name: "benefit_grants_origin"
  end

  create_table "bookings", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.uuid "organization_id", null: false
    t.uuid "member_id"
    t.uuid "occurrence_id", null: false
    t.uuid "entitlement_id"
    t.uuid "checkout_id"
    t.uuid "sale_id"
    t.uuid "booked_by_user_id"
    t.datetime "held_until"
    t.datetime "confirmed_at"
    t.datetime "cancelled_at"
    t.text "cancel_reason"
    t.uuid "cancelled_by_user_id"
    t.datetime "attended_at"
    t.uuid "attended_by_user_id"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.uuid "holder_member_id", null: false
    t.string "guest_name"
    t.string "guest_email"
    t.index ["attended_by_user_id"], name: "index_bookings_on_attended_by_user_id"
    t.index ["booked_by_user_id"], name: "index_bookings_on_booked_by_user_id"
    t.index ["cancelled_by_user_id"], name: "index_bookings_on_cancelled_by_user_id"
    t.index ["checkout_id"], name: "index_bookings_on_checkout_id"
    t.index ["entitlement_id"], name: "index_bookings_on_entitlement_id"
    t.index ["holder_member_id", "created_at"], name: "index_bookings_on_holder_member_id_and_created_at"
    t.index ["id", "organization_id"], name: "index_bookings_on_id_and_organization_id", unique: true
    t.index ["member_id", "created_at"], name: "index_bookings_on_member_id_and_created_at"
    t.index ["occurrence_id", "member_id"], name: "index_bookings_one_live_per_member", unique: true, where: "(cancelled_at IS NULL)"
    t.check_constraint "attended_at IS NULL OR confirmed_at IS NOT NULL AND cancelled_at IS NULL", name: "bookings_attended_confirmed"
    t.check_constraint "cancelled_at IS NULL AND cancel_reason IS NULL OR cancelled_at IS NOT NULL AND cancel_reason IS NOT NULL AND length(btrim(cancel_reason)) > 0", name: "bookings_cancel_shape"
    t.check_constraint "confirmed_at IS NOT NULL AND entitlement_id IS NOT NULL OR confirmed_at IS NULL AND held_until IS NOT NULL AND checkout_id IS NOT NULL", name: "bookings_confirmed_or_held"
    t.check_constraint "member_id IS NOT NULL AND guest_name IS NULL AND guest_email IS NULL OR member_id IS NULL AND guest_name IS NOT NULL AND length(btrim(guest_name::text)) > 0", name: "bookings_member_or_guest"
  end

  create_table "check_ins", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.uuid "organization_id", null: false
    t.uuid "member_id", null: false
    t.uuid "location_id", null: false
    t.uuid "entitlement_id"
    t.uuid "recorded_by_user_id", null: false
    t.string "entry_method", default: "staff", null: false
    t.string "result", null: false
    t.string "denial_reason"
    t.datetime "checked_in_at", null: false
    t.string "idempotency_key", null: false
    t.string "request_fingerprint", null: false
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.text "override_reason"
    t.index ["id", "organization_id"], name: "index_check_ins_on_id_and_organization_id", unique: true
    t.index ["member_id", "checked_in_at"], name: "index_check_ins_on_member_id_and_checked_in_at"
    t.index ["organization_id", "checked_in_at"], name: "index_check_ins_on_organization_id_and_checked_in_at"
    t.index ["organization_id", "idempotency_key"], name: "index_check_ins_on_organization_id_and_idempotency_key", unique: true
    t.index ["recorded_by_user_id"], name: "index_check_ins_on_recorded_by_user_id"
    t.check_constraint "denial_reason IS NULL OR (denial_reason::text = ANY (ARRAY['no_entitlement'::character varying::text, 'location_not_allowed'::character varying::text, 'usage_limit_reached'::character varying::text]))", name: "check_ins_denial_reason"
    t.check_constraint "entry_method::text = 'staff'::text", name: "check_ins_entry_method"
    t.check_constraint "result::text = 'granted'::text AND denial_reason IS NULL AND entitlement_id IS NOT NULL AND override_reason IS NULL OR result::text = 'denied'::text AND denial_reason IS NOT NULL AND entitlement_id IS NULL AND override_reason IS NULL OR result::text = 'granted'::text AND denial_reason IS NOT NULL AND entitlement_id IS NULL AND override_reason IS NOT NULL AND length(btrim(override_reason)) > 0", name: "check_ins_result_shape"
    t.check_constraint "result::text = ANY (ARRAY['granted'::character varying::text, 'denied'::character varying::text])", name: "check_ins_result"
  end

  create_table "checkouts", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.uuid "organization_id", null: false
    t.uuid "member_id", null: false
    t.uuid "price_id", null: false
    t.uuid "occurrence_id"
    t.uuid "sale_id"
    t.bigint "amount_minor", null: false
    t.string "currency", limit: 3, null: false
    t.string "provider", null: false
    t.string "provider_reference", null: false
    t.string "status", default: "open", null: false
    t.datetime "expires_at", null: false
    t.datetime "completed_at"
    t.string "idempotency_key", null: false
    t.string "request_fingerprint", null: false
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.integer "quantity", default: 1, null: false
    t.jsonb "attendees", default: [], null: false
    t.index ["id", "organization_id"], name: "index_checkouts_on_id_and_organization_id", unique: true
    t.index ["member_id"], name: "index_checkouts_on_member_id"
    t.index ["organization_id", "idempotency_key"], name: "index_checkouts_on_organization_id_and_idempotency_key", unique: true
    t.index ["provider", "provider_reference"], name: "index_checkouts_on_provider_and_provider_reference", unique: true
    t.index ["sale_id"], name: "index_checkouts_on_sale_id", unique: true
    t.check_constraint "(status::text = 'paid'::text) = (sale_id IS NOT NULL AND completed_at IS NOT NULL)", name: "checkouts_paid_shape"
    t.check_constraint "amount_minor >= 0", name: "checkouts_amount_non_negative"
    t.check_constraint "quantity >= 1 AND quantity <= 10", name: "checkouts_quantity_range"
    t.check_constraint "status::text = ANY (ARRAY['open'::character varying::text, 'paid'::character varying::text, 'cancelled'::character varying::text])", name: "checkouts_status"
  end

  create_table "entitlement_usages", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.uuid "organization_id", null: false
    t.uuid "entitlement_id", null: false
    t.uuid "check_in_id"
    t.datetime "used_at", null: false
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.uuid "booking_id"
    t.datetime "returned_at"
    t.index ["booking_id"], name: "index_entitlement_usages_on_booking_id", unique: true
    t.index ["check_in_id"], name: "index_entitlement_usages_on_check_in_id", unique: true
    t.index ["entitlement_id"], name: "index_entitlement_usages_on_entitlement_id"
    t.check_constraint "(check_in_id IS NULL) <> (booking_id IS NULL)", name: "entitlement_usages_one_source"
    t.check_constraint "returned_at IS NULL OR booking_id IS NOT NULL", name: "entitlement_usages_only_bookings_return"
  end

  create_table "entitlements", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.uuid "organization_id", null: false
    t.uuid "benefit_grant_id", null: false
    t.uuid "member_id", null: false
    t.uuid "location_id"
    t.string "kind", null: false
    t.string "name", null: false
    t.datetime "starts_at", null: false
    t.datetime "ends_at", null: false
    t.integer "usage_limit"
    t.integer "used_count", default: 0, null: false
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.datetime "revoked_at"
    t.uuid "program_ids", default: [], null: false, array: true
    t.string "program_kind"
    t.uuid "occurrence_id"
    t.index ["benefit_grant_id"], name: "index_entitlements_on_benefit_grant_id"
    t.index ["id", "organization_id"], name: "index_entitlements_on_id_and_organization_id", unique: true
    t.index ["member_id", "ends_at"], name: "index_entitlements_on_member_id_and_ends_at"
    t.check_constraint "ends_at > starts_at", name: "entitlements_positive_length"
    t.check_constraint "kind::text = 'program_access'::text OR program_ids = '{}'::uuid[] AND program_kind IS NULL", name: "entitlements_gym_access_unscoped"
    t.check_constraint "kind::text = ANY (ARRAY['gym_access'::character varying::text, 'program_access'::character varying::text])", name: "entitlements_kind"
    t.check_constraint "occurrence_id IS NULL OR kind::text = 'program_access'::text", name: "entitlements_occurrence_program_access"
    t.check_constraint "program_kind IS NULL OR (program_kind::text = ANY (ARRAY['group_class'::character varying::text, 'event'::character varying::text, 'appointment'::character varying::text]))", name: "entitlements_program_kind"
    t.check_constraint "usage_limit IS NULL OR usage_limit > 0", name: "entitlements_usage_limit_positive"
    t.check_constraint "used_count >= 0 AND (usage_limit IS NULL OR used_count <= usage_limit)", name: "entitlements_used_within_limit"
  end

  create_table "features", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.uuid "organization_id", null: false
    t.string "key", null: false
    t.string "state", default: "off", null: false
    t.boolean "enabled", default: false, null: false
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["organization_id", "key"], name: "index_features_on_organization_id_and_key", unique: true
    t.check_constraint "key::text ~ '^[a-z][a-z0-9_]{0,62}$'::text", name: "features_key_format"
    t.check_constraint "state::text = 'labs'::text OR NOT enabled", name: "features_enabled_only_in_labs"
    t.check_constraint "state::text = ANY (ARRAY['off'::character varying::text, 'labs'::character varying::text, 'on'::character varying::text])", name: "features_state"
  end

  create_table "fulfillments", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.uuid "organization_id", null: false
    t.uuid "sale_line_item_id", null: false
    t.uuid "member_id", null: false
    t.uuid "membership_id"
    t.uuid "fulfilled_by_user_id"
    t.datetime "fulfilled_at", null: false
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.text "early_reason"
    t.bigint "unpaid_minor", default: 0, null: false
    t.datetime "revoked_at"
    t.uuid "revoked_by_user_id"
    t.text "revoke_reason"
    t.index ["fulfilled_by_user_id"], name: "index_fulfillments_on_fulfilled_by_user_id"
    t.index ["id", "organization_id"], name: "index_fulfillments_on_id_and_organization_id", unique: true
    t.index ["membership_id"], name: "index_fulfillments_on_membership_id"
    t.index ["revoked_by_user_id"], name: "index_fulfillments_on_revoked_by_user_id"
    t.index ["sale_line_item_id"], name: "index_fulfillments_on_sale_line_item_id", unique: true
    t.check_constraint "revoked_at IS NULL AND revoked_by_user_id IS NULL AND revoke_reason IS NULL OR revoked_at IS NOT NULL AND revoked_by_user_id IS NOT NULL AND revoke_reason IS NOT NULL AND length(btrim(revoke_reason)) > 0", name: "fulfillments_revoke_shape"
    t.check_constraint "unpaid_minor = 0 AND early_reason IS NULL OR unpaid_minor > 0 AND early_reason IS NOT NULL AND length(btrim(early_reason)) > 0", name: "fulfillments_early_reason"
  end

  create_table "locations", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.uuid "organization_id", null: false
    t.string "name", null: false
    t.string "address"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["id", "organization_id"], name: "index_locations_on_id_and_organization_id", unique: true
    t.index ["organization_id", "name"], name: "index_locations_on_organization_id_and_name", unique: true
  end

  create_table "member_link_codes", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.uuid "organization_id", null: false
    t.uuid "member_id", null: false
    t.uuid "created_by_user_id", null: false
    t.string "code_digest", null: false
    t.datetime "expires_at", null: false
    t.datetime "used_at"
    t.uuid "used_by_user_id"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["code_digest"], name: "index_member_link_codes_on_code_digest", unique: true
    t.index ["created_by_user_id"], name: "index_member_link_codes_on_created_by_user_id"
    t.index ["organization_id", "member_id"], name: "index_member_link_codes_on_organization_id_and_member_id"
    t.index ["used_by_user_id"], name: "index_member_link_codes_on_used_by_user_id"
    t.check_constraint "(used_at IS NULL) = (used_by_user_id IS NULL)", name: "member_link_codes_use_shape"
  end

  create_table "members", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.uuid "organization_id", null: false
    t.uuid "user_id"
    t.string "name", null: false
    t.string "email", null: false
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index "organization_id, lower((email)::text)", name: "index_members_on_organization_id_and_lower_email", unique: true
    t.index ["id", "organization_id"], name: "index_members_on_id_and_organization_id", unique: true
    t.index ["organization_id", "created_at"], name: "index_members_on_organization_id_and_created_at"
    t.index ["organization_id", "user_id"], name: "index_members_on_organization_id_and_user_id", unique: true, where: "(user_id IS NOT NULL)"
    t.index ["user_id"], name: "index_members_on_user_id"
  end

  create_table "membership_periods", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.uuid "organization_id", null: false
    t.uuid "membership_id", null: false
    t.uuid "fulfillment_id", null: false
    t.datetime "starts_at", null: false
    t.datetime "ends_at", null: false
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.datetime "revoked_at"
    t.index ["fulfillment_id"], name: "index_membership_periods_on_fulfillment_id", unique: true
    t.index ["id", "organization_id"], name: "index_membership_periods_on_id_and_organization_id", unique: true
    t.index ["membership_id", "starts_at"], name: "index_membership_periods_on_membership_id_and_starts_at"
    t.check_constraint "ends_at > starts_at", name: "membership_periods_positive_length"
    t.exclusion_constraint "membership_id WITH =, tsrange(starts_at, ends_at, '[)'::text) WITH &&", where: "revoked_at IS NULL", using: :gist, name: "membership_periods_no_overlap"
  end

  create_table "memberships", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.uuid "organization_id", null: false
    t.uuid "member_id", null: false
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["id", "organization_id"], name: "index_memberships_on_id_and_organization_id", unique: true
    t.index ["organization_id", "member_id"], name: "index_memberships_on_organization_id_and_member_id", unique: true
  end

  create_table "occurrences", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.uuid "organization_id", null: false
    t.uuid "program_id", null: false
    t.datetime "starts_at", null: false
    t.datetime "ends_at", null: false
    t.integer "capacity", null: false
    t.datetime "cancelled_at"
    t.text "cancel_reason"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["id", "organization_id"], name: "index_occurrences_on_id_and_organization_id", unique: true
    t.index ["organization_id", "starts_at"], name: "index_occurrences_on_organization_id_and_starts_at"
    t.index ["program_id", "starts_at"], name: "index_occurrences_on_program_id_and_starts_at", unique: true
    t.check_constraint "cancelled_at IS NULL AND cancel_reason IS NULL OR cancelled_at IS NOT NULL AND cancel_reason IS NOT NULL AND length(btrim(cancel_reason)) > 0", name: "occurrences_cancel_shape"
    t.check_constraint "capacity > 0", name: "occurrences_capacity_positive"
    t.check_constraint "ends_at > starts_at", name: "occurrences_positive_length"
  end

  create_table "organization_memberships", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.uuid "organization_id", null: false
    t.uuid "user_id", null: false
    t.string "workos_id"
    t.string "role", null: false
    t.string "status", default: "active", null: false
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.datetime "workos_updated_at"
    t.datetime "workos_deleted_at"
    t.datetime "synced_at"
    t.index ["id", "organization_id"], name: "index_organization_memberships_on_id_and_organization_id", unique: true
    t.index ["organization_id", "user_id"], name: "index_organization_memberships_live", unique: true, where: "(workos_deleted_at IS NULL)"
    t.index ["organization_id", "user_id"], name: "index_organization_memberships_on_organization_id_and_user_id"
    t.index ["user_id"], name: "index_organization_memberships_on_user_id"
    t.index ["workos_id"], name: "index_organization_memberships_on_workos_id", unique: true
    t.check_constraint "status::text = ANY (ARRAY['active'::character varying::text, 'inactive'::character varying::text, 'pending'::character varying::text])", name: "organization_memberships_status"
  end

  create_table "organizations", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.string "workos_id"
    t.string "name", null: false
    t.string "slug", null: false
    t.string "timezone", default: "UTC", null: false
    t.string "currency", limit: 3, null: false
    t.boolean "published", default: false, null: false
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.datetime "workos_updated_at"
    t.datetime "workos_deleted_at"
    t.datetime "workos_synced_at"
    t.string "sale_number_prefix", default: "#", null: false
    t.string "sale_number_suffix", default: "", null: false
    t.integer "next_sale_number", default: 1001, null: false
    t.index ["slug"], name: "index_organizations_on_slug", unique: true
    t.index ["workos_id"], name: "index_organizations_on_workos_id", unique: true
    t.check_constraint "currency::text ~ '^[A-Z]{3}$'::text", name: "organizations_currency_format"
    t.check_constraint "next_sale_number >= 1 AND next_sale_number <= 1000000000", name: "organizations_next_sale_number_range"
    t.check_constraint "sale_number_prefix::text ~ '^[A-Za-z0-9#/._-]{0,12}$'::text", name: "organizations_sale_number_prefix_format"
    t.check_constraint "sale_number_suffix::text ~ '^[A-Za-z0-9#/._-]{0,12}$'::text", name: "organizations_sale_number_suffix_format"
    t.check_constraint "slug::text ~ '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$'::text", name: "organizations_slug_format"
  end

  create_table "payments", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.uuid "organization_id", null: false
    t.uuid "sale_id", null: false
    t.uuid "recorded_by_user_id"
    t.bigint "amount_minor", null: false
    t.string "currency", limit: 3, null: false
    t.string "payment_method", null: false
    t.string "reference"
    t.datetime "received_at", null: false
    t.string "idempotency_key", null: false
    t.string "request_fingerprint", null: false
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.string "provider"
    t.index ["id", "organization_id"], name: "index_payments_on_id_and_organization_id", unique: true
    t.index ["organization_id", "idempotency_key"], name: "index_payments_on_organization_id_and_idempotency_key", unique: true
    t.index ["recorded_by_user_id"], name: "index_payments_on_recorded_by_user_id"
    t.index ["sale_id"], name: "index_payments_on_sale_id"
    t.check_constraint "amount_minor > 0", name: "payments_amount_positive"
    t.check_constraint "payment_method::text = 'online'::text AND provider IS NOT NULL AND recorded_by_user_id IS NULL OR payment_method::text <> 'online'::text AND provider IS NULL AND recorded_by_user_id IS NOT NULL", name: "payments_source_shape"
    t.check_constraint "payment_method::text = ANY (ARRAY['cash'::character varying::text, 'bank_transfer'::character varying::text, 'online'::character varying::text])", name: "payments_payment_method"
  end

  create_table "prices", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.uuid "organization_id", null: false
    t.uuid "product_id", null: false
    t.string "label", null: false
    t.bigint "amount_minor", null: false
    t.string "currency", limit: 3, null: false
    t.integer "duration_days"
    t.boolean "available", default: true, null: false
    t.datetime "archived_at"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.string "idempotency_key"
    t.string "request_fingerprint"
    t.uuid "variant_id"
    t.index ["id", "organization_id"], name: "index_prices_on_id_and_organization_id", unique: true
    t.index ["organization_id", "idempotency_key"], name: "index_prices_on_organization_id_and_idempotency_key", unique: true, where: "(idempotency_key IS NOT NULL)"
    t.index ["product_id"], name: "index_prices_on_product_id"
    t.index ["variant_id"], name: "index_prices_on_variant_id"
    t.check_constraint "amount_minor >= 0", name: "prices_amount_non_negative"
    t.check_constraint "currency::text ~ '^[A-Z]{3}$'::text", name: "prices_currency_format"
    t.check_constraint "duration_days IS NULL OR duration_days > 0", name: "prices_duration_positive"
  end

  create_table "product_benefits", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.uuid "organization_id", null: false
    t.uuid "product_id", null: false
    t.uuid "location_id"
    t.string "kind", default: "gym_access", null: false
    t.string "name", null: false
    t.integer "usage_limit"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.uuid "program_ids", default: [], null: false, array: true
    t.string "program_kind"
    t.uuid "variant_id"
    t.index ["product_id"], name: "index_product_benefits_on_product_id"
    t.index ["variant_id"], name: "index_product_benefits_on_variant_id"
    t.check_constraint "kind::text = 'program_access'::text OR program_ids = '{}'::uuid[] AND program_kind IS NULL", name: "product_benefits_gym_access_unscoped"
    t.check_constraint "kind::text = ANY (ARRAY['gym_access'::character varying::text, 'program_access'::character varying::text])", name: "product_benefits_kind"
    t.check_constraint "program_kind IS NULL OR (program_kind::text = ANY (ARRAY['group_class'::character varying::text, 'event'::character varying::text, 'appointment'::character varying::text]))", name: "product_benefits_program_kind"
    t.check_constraint "usage_limit IS NULL OR usage_limit > 0", name: "product_benefits_usage_limit_positive"
  end

  create_table "product_variants", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.uuid "organization_id", null: false
    t.uuid "product_id", null: false
    t.string "name"
    t.integer "position", default: 0, null: false
    t.datetime "archived_at"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index "product_id, lower((name)::text)", name: "index_product_variants_on_live_name", unique: true, where: "((archived_at IS NULL) AND (name IS NOT NULL))"
    t.index ["id", "organization_id"], name: "index_product_variants_on_id_and_organization_id", unique: true
    t.index ["id", "product_id", "organization_id"], name: "idx_on_id_product_id_organization_id_6ef26a8a59", unique: true
    t.index ["product_id", "position"], name: "index_product_variants_on_product_id_and_position"
    t.check_constraint "name IS NULL OR length(btrim(name::text)) > 0", name: "product_variants_name_present"
  end

  create_table "products", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.uuid "organization_id", null: false
    t.string "name", null: false
    t.text "description"
    t.string "kind", default: "membership", null: false
    t.boolean "published", default: false, null: false
    t.integer "position", default: 0, null: false
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.uuid "program_id"
    t.index ["id", "organization_id"], name: "index_products_on_id_and_organization_id", unique: true
    t.index ["organization_id", "position"], name: "index_products_on_organization_id_and_position"
    t.index ["program_id"], name: "index_products_on_program_id"
    t.check_constraint "(kind::text = 'ticket'::text) = (program_id IS NOT NULL)", name: "products_ticket_program"
    t.check_constraint "kind::text = ANY (ARRAY['membership'::character varying::text, 'pass'::character varying::text, 'ticket'::character varying::text])", name: "products_kind"
  end

  create_table "program_hosts", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.uuid "organization_id", null: false
    t.uuid "program_id", null: false
    t.uuid "organization_membership_id", null: false
    t.integer "position", default: 0, null: false
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["organization_membership_id"], name: "index_program_hosts_on_organization_membership_id"
    t.index ["program_id", "organization_membership_id"], name: "idx_on_program_id_organization_membership_id_e8f781f448", unique: true
  end

  create_table "programs", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.uuid "organization_id", null: false
    t.uuid "location_id", null: false
    t.string "name", null: false
    t.text "description"
    t.string "kind", null: false
    t.integer "capacity", null: false
    t.integer "duration_minutes", null: false
    t.string "host_name"
    t.boolean "published", default: false, null: false
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.string "idempotency_key"
    t.string "request_fingerprint"
    t.index ["id", "organization_id"], name: "index_programs_on_id_and_organization_id", unique: true
    t.index ["organization_id", "idempotency_key"], name: "index_programs_on_organization_id_and_idempotency_key", unique: true, where: "(idempotency_key IS NOT NULL)"
    t.index ["organization_id", "name"], name: "index_programs_on_organization_id_and_name"
    t.check_constraint "capacity > 0", name: "programs_capacity_positive"
    t.check_constraint "duration_minutes > 0 AND duration_minutes <= 1440", name: "programs_duration_range"
    t.check_constraint "kind::text = ANY (ARRAY['group_class'::character varying::text, 'event'::character varying::text, 'appointment'::character varying::text])", name: "programs_kind"
  end

  create_table "refunds", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.uuid "organization_id", null: false
    t.uuid "sale_id", null: false
    t.uuid "payment_id", null: false
    t.uuid "recorded_by_user_id", null: false
    t.bigint "amount_minor", null: false
    t.string "currency", limit: 3, null: false
    t.text "reason", null: false
    t.datetime "refunded_at", null: false
    t.string "idempotency_key", null: false
    t.string "request_fingerprint", null: false
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["organization_id", "idempotency_key"], name: "index_refunds_on_organization_id_and_idempotency_key", unique: true
    t.index ["payment_id"], name: "index_refunds_on_payment_id"
    t.index ["recorded_by_user_id"], name: "index_refunds_on_recorded_by_user_id"
    t.index ["sale_id"], name: "index_refunds_on_sale_id"
    t.check_constraint "amount_minor > 0", name: "refunds_amount_positive"
    t.check_constraint "length(btrim(reason)) > 0", name: "refunds_reason_present"
  end

  create_table "sale_line_items", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.uuid "organization_id", null: false
    t.uuid "sale_id", null: false
    t.uuid "price_id", null: false
    t.uuid "product_id", null: false
    t.string "product_name", null: false
    t.string "price_label", null: false
    t.integer "quantity", default: 1, null: false
    t.bigint "unit_amount_minor", null: false
    t.bigint "total_minor", null: false
    t.string "currency", limit: 3, null: false
    t.jsonb "terms", null: false
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.uuid "variant_id"
    t.string "variant_name"
    t.index ["id", "organization_id"], name: "index_sale_line_items_on_id_and_organization_id", unique: true
    t.index ["price_id"], name: "index_sale_line_items_on_price_id"
    t.index ["sale_id"], name: "index_sale_line_items_on_sale_id"
    t.check_constraint "quantity >= 1 AND quantity <= 10", name: "sale_line_items_quantity_range"
    t.check_constraint "unit_amount_minor >= 0 AND total_minor = (unit_amount_minor * quantity)", name: "sale_line_items_total"
  end

  create_table "sales", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.uuid "organization_id", null: false
    t.uuid "member_id", null: false
    t.uuid "location_id"
    t.uuid "created_by_user_id"
    t.string "currency", limit: 3, null: false
    t.bigint "total_minor", null: false
    t.bigint "paid_minor", default: 0, null: false
    t.datetime "purchased_at", null: false
    t.string "idempotency_key", null: false
    t.string "request_fingerprint", null: false
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.uuid "renews_line_item_id"
    t.bigint "refunded_minor", default: 0, null: false
    t.datetime "voided_at"
    t.uuid "voided_by_user_id"
    t.text "void_reason"
    t.string "channel", default: "desk", null: false
    t.uuid "occurrence_id"
    t.jsonb "attendees", default: [], null: false
    t.integer "number_sequence", null: false
    t.string "number", null: false
    t.index ["created_by_user_id"], name: "index_sales_on_created_by_user_id"
    t.index ["id", "organization_id"], name: "index_sales_on_id_and_organization_id", unique: true
    t.index ["member_id"], name: "index_sales_on_member_id"
    t.index ["occurrence_id"], name: "index_sales_on_occurrence_id"
    t.index ["organization_id", "created_at"], name: "index_sales_on_organization_id_and_created_at"
    t.index ["organization_id", "idempotency_key"], name: "index_sales_on_organization_id_and_idempotency_key", unique: true
    t.index ["organization_id", "number"], name: "index_sales_on_organization_id_and_number", unique: true
    t.index ["organization_id", "number_sequence"], name: "index_sales_on_organization_id_and_number_sequence", unique: true
    t.index ["renews_line_item_id"], name: "index_sales_on_renews_line_item_id"
    t.index ["voided_by_user_id"], name: "index_sales_on_voided_by_user_id"
    t.check_constraint "channel::text = 'desk'::text AND created_by_user_id IS NOT NULL AND location_id IS NOT NULL OR channel::text = 'online'::text AND created_by_user_id IS NULL", name: "sales_channel_shape"
    t.check_constraint "currency::text ~ '^[A-Z]{3}$'::text", name: "sales_currency_format"
    t.check_constraint "number_sequence >= 1", name: "sales_number_sequence_positive"
    t.check_constraint "paid_minor >= 0 AND paid_minor <= total_minor", name: "sales_paid_within_total"
    t.check_constraint "refunded_minor >= 0 AND refunded_minor <= paid_minor", name: "sales_refunded_within_paid"
    t.check_constraint "total_minor >= 0", name: "sales_total_non_negative"
    t.check_constraint "voided_at IS NULL AND voided_by_user_id IS NULL AND void_reason IS NULL OR voided_at IS NOT NULL AND voided_by_user_id IS NOT NULL AND void_reason IS NOT NULL AND length(btrim(void_reason)) > 0", name: "sales_void_shape"
  end

  create_table "users", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.string "workos_id", null: false
    t.string "email", null: false
    t.string "first_name"
    t.string "last_name"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.datetime "workos_updated_at"
    t.datetime "workos_deleted_at"
    t.index ["workos_id"], name: "index_users_on_workos_id", unique: true
  end

  create_table "workos_events", id: :uuid, default: -> { "gen_random_uuid()" }, force: :cascade do |t|
    t.string "workos_id", null: false
    t.string "event_type", null: false
    t.string "subject_id"
    t.string "organization_workos_id"
    t.datetime "occurred_at", null: false
    t.jsonb "payload", null: false
    t.string "status", default: "pending", null: false
    t.string "outcome"
    t.integer "attempts", default: 0, null: false
    t.text "last_error"
    t.datetime "processed_at"
    t.datetime "created_at", null: false
    t.datetime "updated_at", null: false
    t.index ["organization_workos_id", "event_type"], name: "index_workos_events_on_organization_workos_id_and_event_type"
    t.index ["status", "created_at"], name: "index_workos_events_on_status_and_created_at"
    t.index ["subject_id", "event_type"], name: "index_workos_events_on_subject_id_and_event_type"
    t.index ["workos_id"], name: "index_workos_events_on_workos_id", unique: true
    t.check_constraint "attempts >= 0", name: "workos_events_attempts_non_negative"
    t.check_constraint "jsonb_typeof(payload) = 'object'::text", name: "workos_events_payload_object"
    t.check_constraint "status::text = ANY (ARRAY['pending'::character varying::text, 'processed'::character varying::text, 'ignored'::character varying::text, 'failed'::character varying::text])", name: "workos_events_status"
  end

  add_foreign_key "benefit_grants", "fulfillments", column: ["fulfillment_id", "organization_id"], primary_key: ["id", "organization_id"]
  add_foreign_key "benefit_grants", "members", column: ["member_id", "organization_id"], primary_key: ["id", "organization_id"]
  add_foreign_key "benefit_grants", "membership_periods", column: ["membership_period_id", "organization_id"], primary_key: ["id", "organization_id"]
  add_foreign_key "benefit_grants", "organizations"
  add_foreign_key "bookings", "checkouts", column: ["checkout_id", "organization_id"], primary_key: ["id", "organization_id"]
  add_foreign_key "bookings", "entitlements", column: ["entitlement_id", "organization_id"], primary_key: ["id", "organization_id"]
  add_foreign_key "bookings", "members", column: ["holder_member_id", "organization_id"], primary_key: ["id", "organization_id"]
  add_foreign_key "bookings", "members", column: ["member_id", "organization_id"], primary_key: ["id", "organization_id"]
  add_foreign_key "bookings", "occurrences", column: ["occurrence_id", "organization_id"], primary_key: ["id", "organization_id"]
  add_foreign_key "bookings", "organizations"
  add_foreign_key "bookings", "sales", column: ["sale_id", "organization_id"], primary_key: ["id", "organization_id"]
  add_foreign_key "bookings", "users", column: "attended_by_user_id"
  add_foreign_key "bookings", "users", column: "booked_by_user_id"
  add_foreign_key "bookings", "users", column: "cancelled_by_user_id"
  add_foreign_key "check_ins", "entitlements", column: ["entitlement_id", "organization_id"], primary_key: ["id", "organization_id"]
  add_foreign_key "check_ins", "locations", column: ["location_id", "organization_id"], primary_key: ["id", "organization_id"]
  add_foreign_key "check_ins", "members", column: ["member_id", "organization_id"], primary_key: ["id", "organization_id"]
  add_foreign_key "check_ins", "organizations"
  add_foreign_key "check_ins", "users", column: "recorded_by_user_id"
  add_foreign_key "checkouts", "members", column: ["member_id", "organization_id"], primary_key: ["id", "organization_id"]
  add_foreign_key "checkouts", "occurrences", column: ["occurrence_id", "organization_id"], primary_key: ["id", "organization_id"]
  add_foreign_key "checkouts", "organizations"
  add_foreign_key "checkouts", "prices", column: ["price_id", "organization_id"], primary_key: ["id", "organization_id"]
  add_foreign_key "checkouts", "sales", column: ["sale_id", "organization_id"], primary_key: ["id", "organization_id"]
  add_foreign_key "entitlement_usages", "bookings", column: ["booking_id", "organization_id"], primary_key: ["id", "organization_id"]
  add_foreign_key "entitlement_usages", "check_ins", column: ["check_in_id", "organization_id"], primary_key: ["id", "organization_id"]
  add_foreign_key "entitlement_usages", "entitlements", column: ["entitlement_id", "organization_id"], primary_key: ["id", "organization_id"]
  add_foreign_key "entitlement_usages", "organizations"
  add_foreign_key "entitlements", "benefit_grants", column: ["benefit_grant_id", "organization_id"], primary_key: ["id", "organization_id"]
  add_foreign_key "entitlements", "locations", column: ["location_id", "organization_id"], primary_key: ["id", "organization_id"]
  add_foreign_key "entitlements", "members", column: ["member_id", "organization_id"], primary_key: ["id", "organization_id"]
  add_foreign_key "entitlements", "occurrences", column: ["occurrence_id", "organization_id"], primary_key: ["id", "organization_id"]
  add_foreign_key "entitlements", "organizations"
  add_foreign_key "features", "organizations"
  add_foreign_key "fulfillments", "members", column: ["member_id", "organization_id"], primary_key: ["id", "organization_id"]
  add_foreign_key "fulfillments", "memberships", column: ["membership_id", "organization_id"], primary_key: ["id", "organization_id"]
  add_foreign_key "fulfillments", "organizations"
  add_foreign_key "fulfillments", "sale_line_items", column: ["sale_line_item_id", "organization_id"], primary_key: ["id", "organization_id"]
  add_foreign_key "fulfillments", "users", column: "fulfilled_by_user_id"
  add_foreign_key "fulfillments", "users", column: "revoked_by_user_id"
  add_foreign_key "locations", "organizations"
  add_foreign_key "member_link_codes", "members", column: ["member_id", "organization_id"], primary_key: ["id", "organization_id"]
  add_foreign_key "member_link_codes", "organizations"
  add_foreign_key "member_link_codes", "users", column: "created_by_user_id"
  add_foreign_key "member_link_codes", "users", column: "used_by_user_id"
  add_foreign_key "members", "organizations"
  add_foreign_key "members", "users"
  add_foreign_key "membership_periods", "fulfillments", column: ["fulfillment_id", "organization_id"], primary_key: ["id", "organization_id"]
  add_foreign_key "membership_periods", "memberships", column: ["membership_id", "organization_id"], primary_key: ["id", "organization_id"]
  add_foreign_key "membership_periods", "organizations"
  add_foreign_key "memberships", "members", column: ["member_id", "organization_id"], primary_key: ["id", "organization_id"]
  add_foreign_key "memberships", "organizations"
  add_foreign_key "occurrences", "organizations"
  add_foreign_key "occurrences", "programs", column: ["program_id", "organization_id"], primary_key: ["id", "organization_id"]
  add_foreign_key "organization_memberships", "organizations"
  add_foreign_key "organization_memberships", "users"
  add_foreign_key "payments", "organizations"
  add_foreign_key "payments", "sales", column: ["sale_id", "organization_id"], primary_key: ["id", "organization_id"]
  add_foreign_key "payments", "users", column: "recorded_by_user_id"
  add_foreign_key "prices", "organizations"
  add_foreign_key "prices", "product_variants", column: ["variant_id", "product_id", "organization_id"], primary_key: ["id", "product_id", "organization_id"]
  add_foreign_key "prices", "products", column: ["product_id", "organization_id"], primary_key: ["id", "organization_id"]
  add_foreign_key "product_benefits", "locations", column: ["location_id", "organization_id"], primary_key: ["id", "organization_id"]
  add_foreign_key "product_benefits", "organizations"
  add_foreign_key "product_benefits", "product_variants", column: ["variant_id", "product_id", "organization_id"], primary_key: ["id", "product_id", "organization_id"]
  add_foreign_key "product_benefits", "products", column: ["product_id", "organization_id"], primary_key: ["id", "organization_id"]
  add_foreign_key "product_variants", "organizations"
  add_foreign_key "product_variants", "products", column: ["product_id", "organization_id"], primary_key: ["id", "organization_id"]
  add_foreign_key "products", "organizations"
  add_foreign_key "products", "programs", column: ["program_id", "organization_id"], primary_key: ["id", "organization_id"]
  add_foreign_key "program_hosts", "organization_memberships", column: ["organization_membership_id", "organization_id"], primary_key: ["id", "organization_id"]
  add_foreign_key "program_hosts", "organizations"
  add_foreign_key "program_hosts", "programs", column: ["program_id", "organization_id"], primary_key: ["id", "organization_id"], on_delete: :cascade
  add_foreign_key "programs", "locations", column: ["location_id", "organization_id"], primary_key: ["id", "organization_id"]
  add_foreign_key "programs", "organizations"
  add_foreign_key "refunds", "organizations"
  add_foreign_key "refunds", "payments", column: ["payment_id", "organization_id"], primary_key: ["id", "organization_id"]
  add_foreign_key "refunds", "sales", column: ["sale_id", "organization_id"], primary_key: ["id", "organization_id"]
  add_foreign_key "refunds", "users", column: "recorded_by_user_id"
  add_foreign_key "sale_line_items", "organizations"
  add_foreign_key "sale_line_items", "prices", column: ["price_id", "organization_id"], primary_key: ["id", "organization_id"]
  add_foreign_key "sale_line_items", "product_variants", column: ["variant_id", "product_id", "organization_id"], primary_key: ["id", "product_id", "organization_id"]
  add_foreign_key "sale_line_items", "products", column: ["product_id", "organization_id"], primary_key: ["id", "organization_id"]
  add_foreign_key "sale_line_items", "sales", column: ["sale_id", "organization_id"], primary_key: ["id", "organization_id"]
  add_foreign_key "sales", "locations", column: ["location_id", "organization_id"], primary_key: ["id", "organization_id"]
  add_foreign_key "sales", "members", column: ["member_id", "organization_id"], primary_key: ["id", "organization_id"]
  add_foreign_key "sales", "occurrences", column: ["occurrence_id", "organization_id"], primary_key: ["id", "organization_id"]
  add_foreign_key "sales", "organizations"
  add_foreign_key "sales", "sale_line_items", column: ["renews_line_item_id", "organization_id"], primary_key: ["id", "organization_id"]
  add_foreign_key "sales", "users", column: "created_by_user_id"
  add_foreign_key "sales", "users", column: "voided_by_user_id"

  create_function :prevent_price_term_changes, sql_definition: <<-'SQL'
      CREATE OR REPLACE FUNCTION public.prevent_price_term_changes()
       RETURNS trigger
       LANGUAGE plpgsql
      AS $function$
      BEGIN
        IF NEW.organization_id IS DISTINCT FROM OLD.organization_id
          OR NEW.product_id IS DISTINCT FROM OLD.product_id
          OR NEW.variant_id IS DISTINCT FROM OLD.variant_id
          OR NEW.amount_minor IS DISTINCT FROM OLD.amount_minor
          OR NEW.currency IS DISTINCT FROM OLD.currency
          OR NEW.duration_days IS DISTINCT FROM OLD.duration_days THEN
          RAISE EXCEPTION 'price terms are immutable; create a new price' USING ERRCODE = 'check_violation';
        END IF;
        RETURN NEW;
      END;
      $function$
  SQL

  create_function :prevent_update, sql_definition: <<-'SQL'
      CREATE OR REPLACE FUNCTION public.prevent_update()
       RETURNS trigger
       LANGUAGE plpgsql
      AS $function$
      BEGIN
        RAISE EXCEPTION '% rows are immutable', TG_TABLE_NAME USING ERRCODE = 'check_violation';
      END;
      $function$
  SQL

  create_function :prevent_workos_event_changes, sql_definition: <<-'SQL'
      CREATE OR REPLACE FUNCTION public.prevent_workos_event_changes()
       RETURNS trigger
       LANGUAGE plpgsql
      AS $function$
      BEGIN
        IF NEW.workos_id IS DISTINCT FROM OLD.workos_id
          OR NEW.event_type IS DISTINCT FROM OLD.event_type
          OR NEW.subject_id IS DISTINCT FROM OLD.subject_id
          OR NEW.organization_workos_id IS DISTINCT FROM OLD.organization_workos_id
          OR NEW.occurred_at IS DISTINCT FROM OLD.occurred_at
          OR NEW.payload IS DISTINCT FROM OLD.payload THEN
          RAISE EXCEPTION 'accepted WorkOS events are immutable' USING ERRCODE = 'check_violation';
        END IF;
        RETURN NEW;
      END;
      $function$
  SQL

  create_function :assign_product_variant, sql_definition: <<-'SQL'
      CREATE OR REPLACE FUNCTION public.assign_product_variant()
       RETURNS trigger
       LANGUAGE plpgsql
      AS $function$
      BEGIN
        IF NEW.variant_id IS NULL THEN
          SELECT id INTO NEW.variant_id FROM product_variants
            WHERE product_id = NEW.product_id AND organization_id = NEW.organization_id AND archived_at IS NULL
            ORDER BY position, created_at
            LIMIT 1;
          IF NEW.variant_id IS NULL THEN
            INSERT INTO product_variants (organization_id, product_id, position, created_at, updated_at)
              VALUES (NEW.organization_id, NEW.product_id, 0, now(), now())
              RETURNING id INTO NEW.variant_id;
          END IF;
        END IF;
        RETURN NEW;
      END;
      $function$
  SQL

  create_trigger :payments_immutable, sql_definition: <<-SQL
      CREATE TRIGGER payments_immutable BEFORE UPDATE ON public.payments FOR EACH ROW EXECUTE FUNCTION prevent_update()
  SQL

  create_trigger :prices_immutable_terms, sql_definition: <<-SQL
      CREATE TRIGGER prices_immutable_terms BEFORE UPDATE ON public.prices FOR EACH ROW EXECUTE FUNCTION prevent_price_term_changes()
  SQL

  create_trigger :prices_assign_variant, sql_definition: <<-SQL
      CREATE TRIGGER prices_assign_variant BEFORE INSERT ON public.prices FOR EACH ROW EXECUTE FUNCTION assign_product_variant()
  SQL

  create_trigger :product_benefits_assign_variant, sql_definition: <<-SQL
      CREATE TRIGGER product_benefits_assign_variant BEFORE INSERT ON public.product_benefits FOR EACH ROW EXECUTE FUNCTION assign_product_variant()
  SQL

  create_trigger :refunds_immutable, sql_definition: <<-SQL
      CREATE TRIGGER refunds_immutable BEFORE UPDATE ON public.refunds FOR EACH ROW EXECUTE FUNCTION prevent_update()
  SQL

  create_trigger :sale_line_items_immutable, sql_definition: <<-SQL
      CREATE TRIGGER sale_line_items_immutable BEFORE UPDATE ON public.sale_line_items FOR EACH ROW EXECUTE FUNCTION prevent_update()
  SQL

  create_trigger :workos_events_immutable, sql_definition: <<-SQL
      CREATE TRIGGER workos_events_immutable BEFORE UPDATE ON public.workos_events FOR EACH ROW EXECUTE FUNCTION prevent_workos_event_changes()
  SQL
end
