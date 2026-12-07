# WHY: Historical rows from the removed walk-in check-in feature still keep check_in_id without a booking.
class EntitlementUsage < ApplicationRecord
  include TenantOwned

  belongs_to :entitlement
  belongs_to :booking, optional: true
  same_organization_as :entitlement, :booking

  validate { errors.add(:base, "needs a booking") unless booking.present? || (persisted? && check_in_id.present?) }
end
