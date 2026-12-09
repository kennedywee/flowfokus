module RuboCop
  module Cop
    module Flowfokus
      class TenantScope < Base
        MSG = "Do not query tenant-owned model `%<model>s` directly with `.%<method>s` in staff or member controllers. Start from `current_organization`, `Current.organization`, or `Current.member` instead."

        TENANT_OWNED_MODELS = %w[
          BenefitGrant
          Booking
          Checkout
          Entitlement
          EntitlementUsage
          Feature
          Fulfillment
          Location
          Member
          MemberLinkCode
          Membership
          MembershipPeriod
          Occurrence
          Payment
          Price
          Product
          ProductBenefit
          ProductVariant
          Program
          ProgramHost
          Refund
          Sale
          SaleLineItem
        ].freeze

        UNSCOPED_QUERY_METHODS = %i[
          find
          find_by
          find_by!
          where
          all
          first
          first!
          last
          last!
          take
          take!
          sole
          find_sole_by
          find_each
          find_in_batches
          in_batches
          exists?
          any?
          many?
          none?
          empty?
          count
          pluck
          ids
          pick
          delete_all
          update_all
          destroy_all
          destroy_by
          delete_by
        ].freeze

        def on_send(node)
          return unless UNSCOPED_QUERY_METHODS.include?(node.method_name)

          receiver = node.receiver
          return unless receiver&.const_type?

          model_name = extract_const_name(receiver)
          return unless TENANT_OWNED_MODELS.include?(model_name)

          add_offense(node, message: format(MSG, model: model_name, method: node.method_name))
        end

        private

        def extract_const_name(node)
          parts = []
          current = node
          while current&.const_type?
            parts.unshift(current.short_name.to_s)
            current = current.namespace
          end
          return parts.join("::") if current.nil? || current.cbase_type?

          nil
        end
      end
    end
  end
end
