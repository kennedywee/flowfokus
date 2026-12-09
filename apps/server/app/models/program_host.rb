class ProgramHost < ApplicationRecord
  include TenantOwned

  belongs_to :program
  belongs_to :organization_membership
  same_organization_as :program, :organization_membership

  def as_api = { id: organization_membership_id, name: organization_membership.user.name }
end
