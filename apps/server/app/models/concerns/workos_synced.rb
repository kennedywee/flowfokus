# WHY: WorkOS sync lock order prevents deadlocks: (1) Organization EXCLUSIVE for org sync/reconcile or SHARED for membership writes, (2) Users EXCLUSIVE in WorkOS ID order, (3) OrganizationMemberships FOR UPDATE in row ID order. EXCLUSIVE is FOR NO KEY UPDATE so business foreign-key checks (FOR KEY SHARE) never block.
module WorkosSynced
  extend ActiveSupport::Concern

  EXCLUSIVE = "FOR NO KEY UPDATE".freeze
  SHARED = "FOR SHARE".freeze

  included do
    scope :live, -> { where(workos_deleted_at: nil) }
  end

  def self.time(value)
    Time.iso8601(value) if value.is_a?(String)
  rescue ArgumentError
    nil
  end

  def self.id!(data, key = "id")
    value = data.is_a?(Hash) ? data[key] : nil
    raise ArgumentError, "WorkOS data has no #{key}." unless value.is_a?(String) && value.match?(/\A[A-Za-z0-9_\-]{1,255}\z/)

    value
  end

  # WHY: Guard against an API response returning a different record ID before applying updates.
  def self.fetched!(record, id)
    actual = record.is_a?(Hash) ? record["id"] : nil
    raise Flowfokus::WorkosApi::Error, "WorkOS returned #{actual.inspect} when asked for #{id}." unless actual == id

    record
  end

  def workos_deleted? = workos_deleted_at.present?

  def stale_workos_version?(version)
    version.present? && workos_updated_at.present? && version < workos_updated_at
  end

  def same_workos_version?(version)
    version.present? && workos_updated_at.present? && version == workos_updated_at
  end
end
