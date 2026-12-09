module Staff
  class HostsController < BaseController
    def index
      require_permission! "programs:read"
      memberships = current_organization.organization_memberships.active.includes(:user).sort_by { [ _1.user.name.downcase, _1.id ] }
      render_data memberships.map { { id: _1.id, name: _1.user.name } }
    end
  end
end
