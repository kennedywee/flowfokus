module Staff
  class VariantsController < BaseController
    before_action { require_permission! "products:update" }

    def archive
      variant = current_organization.product_variants.find(params[:id])
      variant.archive! unless variant.archived_at
      render_data current_organization.products.includes(variants: %i[benefits prices]).find(variant.product_id).as_staff_api
    end
  end
end
