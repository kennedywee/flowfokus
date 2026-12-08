class Product < ApplicationRecord
  include TenantOwned

  KINDS = %w[membership pass ticket].freeze

  belongs_to :program, optional: true
  same_organization_as :program
  attr_readonly :kind, :program_id

  has_many :variants, -> { order(:position, :created_at) }, class_name: "ProductVariant", inverse_of: :product,
    autosave: true, dependent: :restrict_with_exception

  MAX_VARIANTS = 10

  validates :name, presence: true, length: { maximum: 200 }
  validates :description, length: { maximum: 2_000 }
  validates :kind, inclusion: { in: KINDS }
  validate { errors.add(:program_id, "is required for a ticket and only for a ticket") if ticket? != program_id.present? }
  validate :variants_shape
  after_validation :report_benefit_errors_flat, if: -> { @single_benefit_list }

  before_validation(on: :create) { variants.build(organization:) if variants.empty? && !@variants_missing }
  before_save :release_renamed_variant_names
  before_create { self.position = (organization.products.maximum(:position) || -1) + 1 }

  scope :published, -> { where(published: true) }
  scope :offers, -> { where.not(kind: "ticket") }

  def ticket? = kind == "ticket"
  def membership? = kind == "membership"

  def live_variants = variants.select(&:live?)
  def default_variant = live_variants.first || variants.build(organization:)

  # WHY: Older clients send one benefit list. It belongs to the first live variant.
  def replace_benefits(list)
    @single_benefit_list = true
    default_variant.replace_benefits(list)
  end

  # WHY: A variant left out is kept. Archiving is its own action, so a stale form never archives one.
  def apply_variants(list)
    @variants_missing = Array(list).empty?
    Array(list).each do |attributes|
      attributes = attributes.to_h.symbolize_keys
      variant = attributes[:id].present? ? live_variants.find { _1.id == attributes[:id] } : nil
      raise ActiveRecord::RecordNotFound, "Variant #{attributes[:id]} was not found" if attributes[:id].present? && !variant

      variant ||= variants.build(organization:, position: (variants.map(&:position).max || -1) + 1)
      variant.name = attributes[:name] if attributes.key?(:name)
      variant.replace_benefits(attributes[:benefits]) if attributes.key?(:benefits) || variant.new_record?
      variant.set_price(attributes[:price]) if attributes[:price].present?
    end
  end

  def find_live_variant!(id)
    return default_variant if id.blank?

    live_variants.find { _1.id == id } || raise(ActiveRecord::RecordNotFound, "Variant #{id} was not found")
  end

  def add_price!(label:, amount_minor:, duration_days:, variant_id: nil)
    with_lock do
      variant = find_live_variant!(variant_id)
      variant.prices.create!(organization:, product: self, label:, amount_minor:, duration_days: (duration_days unless ticket?),
        currency: organization.currency)
    end
  end

  def covers?(program) = live_variants.any? { _1.covers?(program) }

  def as_public_api(location_names, program_names = {})
    sold = live_variants.select(&:sellable?)
    {
      id:, name:, description:, kind:,
      benefits: (sold.first || default_variant).live_benefits.map { _1.as_public_api(location_names, program_names) },
      prices: sold.flat_map { _1.prices.select(&:sellable?) }.map(&:as_public_api),
      variants: sold.map { _1.as_public_api(location_names, program_names) }
    }
  end

  def as_staff_api
    {
      id:, name:, description:, published:, kind:, program_id:,
      benefits: default_variant.live_benefits.map(&:as_api),
      prices: variants.flat_map(&:prices).sort_by { [ _1.amount_minor, _1.created_at ] }.map(&:as_api),
      variants: variants.map(&:as_api)
    }
  end

  private
    def report_benefit_errors_flat
      nested = errors.select { _1.attribute.start_with?("variants.benefits") }
      nested.each { errors.add(_1.attribute.to_s.delete_prefix("variants.").to_sym, _1.message) }
      nested.map(&:attribute).uniq.each { errors.delete(_1) }
    end

    # WHY: Live names are unique in the database and variants save one at a time, so swapping two names would collide midway.
    def release_renamed_variant_names
      renamed = variants.select { _1.persisted? && _1.name_changed? }.map(&:id)
      variants.where(id: renamed).update_all(name: nil) if renamed.any?
    end

    def variants_shape
      live = live_variants
      return errors.add(:variants, "must include at least one variant") if live.empty? || @variants_missing

      errors.add(:variants, "can include at most #{MAX_VARIANTS} variants") if live.size > MAX_VARIANTS
      errors.add(:variants, "each need a name when a product has more than one") if live.size > 1 && live.any? { _1.name.blank? }
      names = live.filter_map { _1.name&.downcase }
      errors.add(:variants, "need different names") if names.uniq.size < names.size
    end
end
