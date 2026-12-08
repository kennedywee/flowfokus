class SaleLineItem < ApplicationRecord
  include TenantOwned

  belongs_to :sale
  belongs_to :price
  belongs_to :product
  belongs_to :variant, class_name: "ProductVariant", optional: true
  has_one :fulfillment, dependent: :restrict_with_exception
  same_organization_as :sale, :price, :product

  validates :quantity, numericality: { only_integer: true, greater_than_or_equal_to: 1, less_than_or_equal_to: AttendeeList::MAX }
  validate { errors.add(:quantity, "must be 1 for a membership") if quantity.to_i > 1 && membership? }
  validate { errors.add(:quantity, "must be 1 for a pass without a use limit") if quantity.to_i > 1 && pass? && !limited? }
  validates :product_name, :price_label, presence: true
  validate :terms_shape

  before_update { raise ActiveRecord::ReadOnlyRecord, "Sale line items are immutable" }

  def self.snapshot(price, quantity: 1)
    product = price.product
    variant = price.variant
    {
      organization: price.organization,
      price:,
      product:,
      product_name: product.name,
      variant:,
      variant_name: variant.name,
      price_label: price.label,
      quantity:,
      unit_amount_minor: price.amount_minor,
      total_minor: price.amount_minor * quantity,
      currency: price.currency,
      terms: {
        "kind" => product.kind, "duration_days" => price.duration_days,
        "benefits" => variant.benefits.map { |b| b.terms.stringify_keys }
      }
    }
  end

  def renewal_snapshot
    attributes.slice(*%w[organization_id price_id product_id variant_id product_name variant_name price_label quantity
      unit_amount_minor total_minor currency terms]).symbolize_keys
  end

  # WHY: Legacy sale lines written before passes and tickets existed omit kind in terms.
  def kind = terms.fetch("kind", "membership")
  def ticket? = terms.is_a?(Hash) && kind == "ticket"
  def membership? = kind == "membership"
  def pass? = kind == "pass"
  def limited? = terms.is_a?(Hash) && Array(terms["benefits"]).any? { _1["usage_limit"] }
  def duration = terms.fetch("duration_days").days
  def benefit_terms = terms.fetch("benefits")

  def as_api
    {
      id:, price_id:, product_id:, product_name:, variant_name:, price_label:, quantity:,
      unit_amount_minor:, total_minor:, currency:, fulfillment: fulfillment&.as_api,
      terms: { kind:, duration_days: terms["duration_days"], benefits: benefit_terms.map { _1.symbolize_keys.reverse_merge(program_ids: [], program_kind: nil) } }
    }
  end

  private
    def terms_shape
      return errors.add(:terms, "must include kind, duration_days, and benefits") unless terms.is_a?(Hash)

      duration = terms["duration_days"]
      duration_ok = ticket? ? duration.nil? : (duration.is_a?(Integer) && duration.positive?)
      unless Product::KINDS.include?(kind) && duration_ok && terms["benefits"].is_a?(Array)
        errors.add(:terms, "must include kind, duration_days, and benefits")
      end
    end
end
