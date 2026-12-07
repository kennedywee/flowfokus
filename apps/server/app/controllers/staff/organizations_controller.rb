module Staff
  class OrganizationsController < BaseController
    def show
      render_organization
    end

    # WHY: Name syncs from WorkOS and currency stays fixed once prices and sales exist. Sale numbering only affects new sales.
    def update
      require_permission! "settings:manage"
      current_organization.update_settings!(params.permit(:timezone, :published, :sale_number_prefix, :sale_number_suffix, :next_sale_number))
      render_organization
    end

    private
      def render_organization
        render_data current_organization.reload.as_staff_api(user: Current.user, permissions: Current.permissions, demo: Current.demo)
      end
  end
end
