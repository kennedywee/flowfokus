module Staff
  class FulfillmentsController < BaseController
    def create
      require_permission! "purchases:fulfill"
      sale = current_organization.sales.includes(:line_items).find(params[:sale_id])
      early_reason = params[:early_reason].presence
      require_permission! "purchases:fulfill_unpaid" if early_reason && !sale.paid_in_full?
      _fulfillment, created = sale.fulfill!(actor: Current.user, early_reason:, line_item_ids:)
      render_data current_organization.sales.with_details.find(sale.id).as_api, status: created_or_replayed(created)
    end

    private
      def line_item_ids
        return unless params.key?(:line_item_ids)

        ids = params[:line_item_ids]
        raise ActionController::BadRequest, "line_item_ids must list at least one item." unless ids.is_a?(Array) && ids.any?

        ids.map(&:to_s)
      end
  end
end
