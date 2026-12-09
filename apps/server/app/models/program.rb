class Program < ApplicationRecord
  include TenantOwned
  include Idempotent

  KINDS = %w[group_class event appointment].freeze
  MAX_WEEKS = 26
  MAX_HOSTS = 20

  class InvalidSchedule < StandardError; end

  self.ignored_columns += %w[host_name]

  belongs_to :location
  has_many :program_hosts, -> { order(:position, :created_at) }, autosave: true, validate: false, dependent: :delete_all
  has_many :occurrences, -> { order(:starts_at) }, dependent: :restrict_with_exception
  has_many :ticket_products, -> { where(kind: "ticket") }, class_name: "Product", dependent: :restrict_with_exception
  same_organization_as :location

  normalizes :name, with: ->(name) { name.squish }

  validates :name, presence: true, length: { maximum: 200 }
  validates :description, length: { maximum: 2_000 }
  validates :kind, inclusion: { in: KINDS }
  validates :capacity, numericality: { only_integer: true, greater_than: 0, less_than_or_equal_to: 10_000 }
  validates :duration_minutes, numericality: { only_integer: true, greater_than: 0, less_than_or_equal_to: 1_440 }
  validate { errors.add(:location_id, "was not found") if location_id.present? && location.nil? }
  validate :publish_needs_ticket, if: -> { published && will_save_change_to_published? }
  validate :hosts_are_staff
  before_validation { program_hosts.select(&:new_record?).each { _1.organization_id = organization_id } }

  scope :published, -> { where(published: true) }
  scope :by_name, -> { order(:name, :id) }
  scope :with_hosts, -> { includes(program_hosts: { organization_membership: :user }) }

  def host_ids=(ids)
    ids = Array(ids).compact_blank.uniq
    program_hosts.each { _1.mark_for_destruction unless ids.include?(_1.organization_membership_id) }
    ids.each_with_index do |id, position|
      host = program_hosts.find { _1.organization_membership_id == id } || program_hosts.build(organization_membership_id: id)
      host.position = position
    end
  end

  def hosts = program_hosts.reject(&:marked_for_destruction?)

  def host_name = hosts.map { _1.organization_membership.user.name }.join(", ").presence

  def ticket_product = ticket_products.first

  def self.add!(organization:, idempotency_key:, attributes:)
    attributes = attributes.to_h.symbolize_keys
    fingerprint = Idempotent.fingerprint(**attributes)
    with_idempotency(organization.programs, key: idempotency_key, fingerprint:) do
      organization.programs.create!(**attributes, idempotency_key:, request_fingerprint: fingerprint)
    end
  end

  def add_ticket!(label:, amount_minor:, idempotency_key: nil)
    fingerprint = Idempotent.fingerprint(program_id: id, label:, amount_minor:)
    if idempotency_key && (existing = Price.replay(organization.prices, key: idempotency_key, fingerprint:))
      return [ existing, false ]
    end

    transaction do
      lock!
      product = ticket_product || organization.products.new(
        kind: "ticket", program: self, name: "#{name} ticket", published: true,
        description: "Entry to one #{kind.humanize(capitalize: false)} of #{name}."
      ).tap do |created|
        created.replace_benefits([ { kind: "program_access", name: "Entry to #{name}", usage_limit: 1, location_id:, program_ids: [ id ] } ])
        created.save!
      end
      price = product.default_variant.prices.create!(organization:, product:, label:, amount_minor:, currency: organization.currency, duration_days: nil,
        idempotency_key:, request_fingerprint: (fingerprint if idempotency_key))
      [ price, true ]
    end
  rescue ActiveRecord::RecordNotUnique => error
    raise unless idempotency_key && error.message.include?("idempotency_key")

    [ Price.replay(organization.prices, key: idempotency_key, fingerprint:) || raise, false ]
  end

  def schedule!(date:, time:, weeks: 1, weekdays: nil)
    weeks = Integer(weeks, exception: false)
    raise InvalidSchedule, "weeks must be between 1 and #{MAX_WEEKS}" unless weeks&.between?(1, MAX_WEEKS)

    first = Date.iso8601(date.to_s)
    days = weekdays.nil? ? [ first.wday ] : Array(weekdays).map { Integer(_1, exception: false) }
    raise InvalidSchedule, "weekdays must be 0 to 6, each once" unless days.any? && days.all? { _1&.between?(0, 6) } && days.uniq.size == days.size

    hour, minute = parse_time(time)
    zone = organization.time_zone

    transaction do
      (first...(first + (weeks * 7))).filter_map do |day|
        next unless days.include?(day.wday)

        starts_at = zone.local(day.year, day.month, day.day, hour, minute)
        next if occurrences.exists?(starts_at:)

        occurrences.create!(organization:, starts_at:, ends_at: starts_at + duration_minutes.minutes, capacity:)
      end
    end
  rescue Date::Error
    raise InvalidSchedule, "date must be YYYY-MM-DD"
  end

  def accepted_products(products = organization.products.offers.includes(variants: :benefits))
    products.select { _1.covers?(self) }
  end

  def ticket_prices = ticket_product&.default_variant&.prices&.select(&:sellable?) || []

  def as_detail_api(at: Time.current)
    upcoming = occurrences.where("ends_at > ?", at.in_time_zone(organization.time_zone).beginning_of_day).limit(200).to_a
    taken = Occurrence.taken_counts(upcoming.map(&:id), at)
    as_api.merge(
      location_name: location.name,
      occurrences: upcoming.map { _1.as_api(at:, taken: taken.fetch(_1.id, 0)) },
      ticket: ticket_product&.then { |product| { product_id: product.id, prices: product.default_variant.prices.map(&:as_api) } },
      accepted_by: accepted_products.map { { id: _1.id, name: _1.name, kind: _1.kind } }
    )
  end

  def as_summary_api = { id:, name:, kind:, location_id:, host_name:, hosts: hosts.map(&:as_api), published: }

  def as_api
    {
      id:, name:, description:, kind:, location_id:, capacity:, duration_minutes:, host_name:, hosts: hosts.map(&:as_api),
      published:, created_at: api_time(created_at)
    }
  end

  def as_public_api(location_names)
    { id:, name:, description:, kind:, location_name: location_names[location_id], duration_minutes:, host_name: }
  end

  private
    def hosts_are_staff
      errors.add(:host_ids, "can have at most #{MAX_HOSTS} hosts") if hosts.size > MAX_HOSTS
      added = program_hosts.select(&:new_record?).map(&:organization_membership_id)
      return if added.empty?

      found = OrganizationMembership.active.where(organization_id:, id: added.compact).pluck(:id)
      errors.add(:host_ids, "were not found") if (added - found).any?
    end

    def publish_needs_ticket
      errors.add(:published, "needs a ticket on sale first") if ticket_prices.empty?
    end

    def parse_time(value)
      match = /\A([01]\d|2[0-3]):([0-5]\d)\z/.match(value.to_s)
      raise InvalidSchedule, "time must be HH:MM" unless match

      [ match[1].to_i, match[2].to_i ]
    end
end
