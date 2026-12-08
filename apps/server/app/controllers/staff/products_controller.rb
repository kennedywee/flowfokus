module Staff
  class ProductsController < BaseController
    BENEFIT_FIELDS = [ :kind, :name, :usage_limit, :location_id, :program_kind, { program_ids: [] } ].freeze

    def index
      require_permission! "products:read"
      render_data current_organization.products.offers.includes(variants: %i[benefits prices]).map(&:as_staff_api)
    end

    def create
      require_permission! "products:create"
      product = current_organization.products.new(product_params.merge(kind: offer_kind))
      if params.key?(:variants)
        product.apply_variants(variant_params)
      else
        product.replace_benefits(benefit_params)
      end
      product.save!
      render_data product.reload.as_staff_api, status: :created
    end

    def update
      require_permission! "products:update"
      product = current_organization.products.offers.find(params[:id])
      product.with_lock do
        product.assign_attributes(product_params)
        product.apply_variants(variant_params) if params.key?(:variants)
        product.replace_benefits(benefit_params) if params.key?(:benefits)
        product.save!
      end
      render_data product.reload.as_staff_api
    end

    private
      def product_params = params.permit(:name, :description, :published)
      def benefit_params = params.permit(benefits: BENEFIT_FIELDS).fetch(:benefits, [])
      def variant_params
        params.permit(variants: [ :id, :name, { benefits: BENEFIT_FIELDS, price: %i[label amount_minor duration_days] } ]).fetch(:variants, [])
      end

      def offer_kind
        kind = params.fetch(:kind, "membership").to_s
        raise ActionController::BadRequest, "kind must be membership or pass" unless %w[membership pass].include?(kind)

        kind
      end
  end
end
