class Price < ApplicationRecord
  include TenantOwned
  include Idempotent

  belongs_to :product
  belongs_to :variant, class_name: "ProductVariant", inverse_of: :prices
  has_many :sale_line_items, dependent: :restrict_with_exception
  same_organization_as :product

  attr_readonly :product_id, :variant_id, :amount_minor, :currency, :duration_days

  before_validation(on: :create) { self.variant ||= product&.default_variant }

  validates :label, presence: true, length: { maximum: 200 }
  validates :amount_minor, numericality: { only_integer: true, greater_than_or_equal_to: 0 }
  validates :duration_days, numericality: { only_integer: true, greater_than: 0, less_than_or_equal_to: 3_660 }, unless: :for_ticket?
  validates :duration_days, absence: { message: "is set by the ticket's time" }, if: :for_ticket?
  validates :currency, format: { with: /\A[A-Z]{3}\z/ }
  validate :currency_matches_organization, on: :create
  validate :archived_stays_off_sale, on: :update
  validate :variant_matches_product, on: :create

  def sellable? = available && archived_at.nil?
  def for_ticket? = product&.ticket?

  def archive!(at: Time.current) = update!(available: false, archived_at: at)

  def as_api
    { id:, variant_id:, label:, amount_minor:, currency:, duration_days:, available: sellable?, archived_at: api_time(archived_at) }
  end

  def as_public_api = { id:, variant_id:, label:, amount_minor:, currency:, duration_days: }

  private
    def variant_matches_product
      return if variant.nil?

      errors.add(:variant_id, "must belong to the product") unless variant.product_id == product_id
      errors.add(:variant_id, "is archived") unless variant.live?
    end

    def archived_stays_off_sale
      errors.add(:available, "cannot change on an archived price") if archived_at_was.present? && available_changed?
    end

    def currency_matches_organization
      return if organization.nil? || currency == organization.currency

      errors.add(:currency, "must match the organization currency")
    end
end
