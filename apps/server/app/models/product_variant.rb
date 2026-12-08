class ProductVariant < ApplicationRecord
  include TenantOwned

  class LastLiveVariant < StandardError; end

  belongs_to :product, inverse_of: :variants
  has_many :benefits, -> { order(:created_at) }, class_name: "ProductBenefit", foreign_key: :variant_id,
    inverse_of: :variant, autosave: true, dependent: :restrict_with_exception
  has_many :prices, -> { order(:amount_minor, :created_at) }, foreign_key: :variant_id, inverse_of: :variant,
    autosave: true, dependent: :restrict_with_exception
  same_organization_as :product
  attr_readonly :product_id

  MAX_BENEFITS = 10

  normalizes :name, with: ->(name) { name.strip.presence }
  validates :name, length: { maximum: 200 }
  validate :benefits_present, if: -> { @benefits_replaced }

  def live? = archived_at.nil?
  def live_benefits = benefits.reject(&:marked_for_destruction?)

  def covers?(program)
    live_benefits.any? do |benefit|
      benefit.kind == "program_access" && benefit.program_scope.covers?(program) &&
        (benefit.location_id.nil? || benefit.location_id == program.location_id)
    end
  end

  def sellable? = live? && prices.any?(&:sellable?)

  def current_price
    live = prices.select { _1.persisted? && _1.archived_at.nil? }
    live.find(&:available) || live.first
  end

  # WHY: Price terms never change, so a new amount or length is a new price. The old one is archived and past sales keep it.
  def set_price(attributes, at: Time.current)
    attributes = attributes.to_h.symbolize_keys
    amount_minor, duration_days = attributes.values_at(:amount_minor, :duration_days)
    label = attributes[:label].presence || "#{duration_days} days"
    current = current_price
    if current && current.amount_minor == amount_minor && current.duration_days == duration_days
      current.label = label if attributes[:label].present?
      return current
    end

    available = current.nil? || current.available
    prices.each { _1.assign_attributes(available: false, archived_at: at) if _1.persisted? && _1.archived_at.nil? }
    prices.build(organization:, product:, label:, amount_minor:, duration_days:, available:, currency: organization&.currency)
  end

  def replace_benefits(list)
    @benefits_replaced = true
    benefits.each(&:mark_for_destruction)
    Array(list).first(MAX_BENEFITS + 1).each do |attributes|
      attributes = attributes.to_h.symbolize_keys
      kind = attributes[:kind].presence || "gym_access"
      benefits.build(organization:, product:, kind:, name: attributes[:name],
        usage_limit: attributes[:usage_limit].presence, location_id: attributes[:location_id].presence,
        program_ids: kind == "program_access" ? Array(attributes[:program_ids]).compact_blank.uniq : [],
        program_kind: (attributes[:program_kind].presence if kind == "program_access"))
    end
  end

  def archive!(at: Time.current)
    transaction do
      product.lock!
      reload
      next if archived_at

      raise LastLiveVariant, "A product keeps at least one variant." if product.variants.where(archived_at: nil).where.not(id:).none?

      update!(archived_at: at)
      prices.each { _1.archive!(at:) unless _1.archived_at }
    end
  end

  def as_api
    { id:, name:, archived_at: api_time(archived_at), benefits: live_benefits.map(&:as_api), prices: prices.map(&:as_api) }
  end

  def as_public_api(location_names, program_names = {})
    {
      id:, name:,
      benefits: live_benefits.map { _1.as_public_api(location_names, program_names) },
      prices: prices.select(&:sellable?).map(&:as_public_api)
    }
  end

  private
    def benefits_present
      kept = live_benefits
      errors.add(:benefits, "must include at least one benefit") if kept.empty?
      errors.add(:benefits, "can include at most #{MAX_BENEFITS} benefits") if kept.size > MAX_BENEFITS
    end
end
