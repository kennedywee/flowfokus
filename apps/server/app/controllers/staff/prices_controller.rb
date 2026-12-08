module Staff
  # WHY: Price terms are immutable once created, so updates return the whole product and changes create a new price.
  class PricesController < BaseController
    before_action { require_permission! "products:update" }

    def create
      product = current_organization.products.offers.find(params[:product_id])
      product.add_price!(label: params[:label], amount_minor: params[:amount_minor], duration_days: params[:duration_days],
        variant_id: params[:variant_id])
      render_product product, status: :created
    end

    def update
      price = find_price
      price.update!(params.permit(:label, :available))
      render_product price.product
    end

    def archive
      price = find_price
      price.archive! unless price.archived_at
      render_product price.product
    end

    private
      def find_price = current_organization.prices.find(params[:id])

      def render_product(product, status: :ok)
        render_data current_organization.products.includes(variants: %i[benefits prices]).find(product.id).as_staff_api, status:
      end
  end
end
