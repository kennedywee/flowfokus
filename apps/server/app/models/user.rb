# WHY: WorkOS sync matches users by WorkOS ID only and never merges by email.
class User < ApplicationRecord
  include WorkosSynced

  has_many :organization_memberships, dependent: :restrict_with_exception
  has_many :members, dependent: :restrict_with_exception

  normalizes :email, with: ->(email) { email.strip.downcase }
  validates :workos_id, presence: true, uniqueness: true
  # WHY: A deletion event can arrive before user details exist; tombstones have no email while live users require one.
  validates :email, presence: true, unless: :workos_deleted?

  # WHY: `authoritative` marks live API data that can replace equal-version state, unlike webhook events.
  def self.sync_from_workos!(data, deleted: false, at: Time.current, authoritative: false)
    workos_id = WorkosSynced.id!(data)
    version = WorkosSynced.time(data["updated_at"]) || at
    tries = 0

    begin
      user = lock(WorkosSynced::EXCLUSIVE).find_by(workos_id:)

      if deleted
        return :already_deleted if user&.workos_deleted?

        # WHY: Reserve the unique WorkOS ID even mid-flight so a losing concurrent creator finds this tombstone instead of resurrecting a deleted user.
        user ||= new(workos_id:, email: data["email"].to_s,
          first_name: data["first_name"].presence, last_name: data["last_name"].presence)
        user.assign_attributes(workos_deleted_at: at, workos_updated_at: [ version, user.workos_updated_at ].compact.max)
        transaction(requires_new: true) { user.save! }
        user.organization_memberships.live.order(:id).lock.to_a.each { _1.tombstone!(at:) }
        return :deleted
      end

      return :deleted_remotely if user&.workos_deleted? || WorkosEvent.deleted?("user", workos_id)
      return :stale if user&.stale_workos_version?(version)

      user ||= new(workos_id:)
      same_version = user.same_workos_version?(version)
      user.assign_attributes(email: data["email"], first_name: data["first_name"].presence,
        last_name: data["last_name"].presence, workos_updated_at: version)
      return :unchanged unless user.changed?
      return :version_conflict if same_version && !authoritative

      if user.persisted?
        user.save!
        return :updated
      end

      # WHY: Savepoint keeps the caller's transaction usable if a concurrent insert wins the unique index race.
      transaction(requires_new: true) { user.save! }
      :created
    rescue ActiveRecord::RecordNotUnique, ActiveRecord::RecordInvalid => error
      raise unless user&.new_record? && workos_id_taken?(error) && (tries += 1) == 1

      retry
    end
  end

  def self.workos_id_taken?(error)
    case error
    when ActiveRecord::RecordNotUnique
      error.cause.respond_to?(:result) &&
        error.cause.result&.error_field(PG::PG_DIAG_CONSTRAINT_NAME) == "index_users_on_workos_id"
    when ActiveRecord::RecordInvalid
      errors = error.record.errors
      errors.attribute_names == [ :workos_id ] && errors.details[:workos_id].all? { _1[:error] == :taken }
    end
  end
  private_class_method :workos_id_taken?

  def name = [ first_name, last_name ].compact_blank.join(" ").presence || email
end
