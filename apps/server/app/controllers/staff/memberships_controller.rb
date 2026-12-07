module Staff
  class MembershipsController < ApplicationController
    include Authentication

    def index
      claims = verified_claims!
      user = user_for!(claims)

      if (current = claims.organization_workos_id && Organization.find_by(workos_id: claims.organization_workos_id)) && !claims.demo?
        OrganizationMembership.observe!(organization: current, user:, role: claims.role)
      end

      memberships = user.organization_memberships.active.joins(:organization)
        .where.not(organizations: { workos_id: nil }).where(organizations: { workos_deleted_at: nil })
        .includes(:organization).order("organizations.name")
      memberships = memberships.where(organizations: { workos_id: claims.organization_workos_id }) if claims.demo?

      render_data memberships.map(&:as_api)
    end
  end
end
