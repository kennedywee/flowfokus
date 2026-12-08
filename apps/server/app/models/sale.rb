class Sale < ApplicationRecord
  include TenantOwned
  include Idempotent

  class PriceUnavailable < StandardError
    def initialize(msg = "This price is archived or not available for new sales.") = super
  end

  class Voided < StandardError
    def initialize(msg = "This sale is void. Record a new sale instead.") = super
  end

  class NotVoidable < StandardError; end

  class OccurrenceRequired < StandardError; end

  class RenewalUnavailable < StandardError
    def initialize(msg = "This member has no fulfilled membership to renew. Sell a new membership instead.") = super
  end

  belongs_to :member
  CHANNELS = %w[desk online].freeze
  MAX_LINES = 20

  belongs_to :location, optional: true
  belongs_to :occurrence, optional: true
  belongs_to :created_by_user, class_name: "User", optional: true
  belongs_to :renews_line_item, class_name: "SaleLineItem", optional: true
  belongs_to :voided_by_user, class_name: "User", optional: true
  has_many :line_items, -> { order(:created_at, :id) }, class_name: "SaleLineItem", inverse_of: :sale,
    validate: false, dependent: :restrict_with_exception
  has_many :fulfillments, through: :line_items
  has_one :checkout, dependent: :restrict_with_exception
  has_many :bookings, -> { order(:created_at, :id) }, dependent: :restrict_with_exception
  has_many :payments, -> { order(:received_at, :created_at) }, dependent: :restrict_with_exception
  has_many :refunds, -> { order(:refunded_at, :created_at) }, dependent: :restrict_with_exception
  same_organization_as :member, :location, :renews_line_item, :occurrence

  validates :channel, inclusion: { in: CHANNELS }
  validates :created_by_user, presence: true, if: -> { channel == "desk" }

  validates :currency, format: { with: /\A[A-Z]{3}\z/ }
  validates :total_minor, numericality: { only_integer: true, greater_than_or_equal_to: 0 }
  validates :paid_minor, numericality: { only_integer: true, greater_than_or_equal_to: 0, less_than_or_equal_to: :total_minor }
  validate :lines_shape, on: :create
  attr_readonly :number, :number_sequence
  before_create { self.number_sequence, self.number = organization.take_sale_number! }

  scope :newest_first, -> { order(created_at: :desc, id: :desc) }
  scope :with_details, -> {
    includes(:member, :refunds, { occurrence: :program }, payments: :refunds, line_items: { fulfillment: :membership_period })
  }
  scope :open, -> { where(voided_at: nil) }

  def self.record!(organization:, actor:, idempotency_key:, member_id:, location_id:, price_id: nil, lines: nil,
    occurrence_id: nil, quantity: 1, attendees: nil, at: Time.current)
    requested = lines.nil? ? [ { price_id: price_id.to_s, quantity: } ] : requested_lines(lines)
    fingerprint = record_fingerprint(member_id:, location_id:, price_id:, requested: (requested unless lines.nil?),
      occurrence_id:, quantity:, attendees:)

    with_idempotency(organization.sales, key: idempotency_key, fingerprint:) do
      member = organization.members.find_by(id: member_id)
      location = organization.locations.find_by(id: location_id)
      prices = organization.prices.includes(:product, variant: :benefits).where(id: requested.pluck(:price_id)).index_by(&:id)

      sale = organization.sales.new(
        member:, location:, created_by_user: actor, purchased_at: at,
        idempotency_key:, request_fingerprint: fingerprint, paid_minor: 0
      )
      sale.errors.add(:member_id, "was not found") unless member
      sale.errors.add(:location_id, "was not found") unless location
      if lines.nil?
        sale.errors.add(:price_id, "was not found") unless prices[price_id.to_s]
      elsif requested.empty?
        sale.errors.add(:lines, "must include a product")
      elsif requested.any? { !prices[_1[:price_id]] }
        sale.errors.add(:lines, "include a price that was not found")
      end
      raise ActiveRecord::RecordInvalid, sale if sale.errors.any?
      raise PriceUnavailable unless prices.values.all?(&:sellable?)

      if requested.one?
        price = prices.fetch(requested.first[:price_id])
        sale.occurrence = ticket_occurrence!(organization, price, occurrence_id, at:)
      elsif occurrence_id.present?
        raise OccurrenceRequired, "Only a ticket is sold for a time."
      end
      if sale.occurrence
        quantity = attendee_count(requested.first[:quantity])
        sale.attendees = AttendeeList.build(buyer: member, quantity:, entries: attendees, other_members: true)
        sale.line_items.build(SaleLineItem.snapshot(price, quantity:))
      else
        raise AttendeeList::Invalid, "Only a ticket names who comes to each spot." if attendees.present?

        sale.attendees = []
        requested.each do |line|
          sale.line_items.build(SaleLineItem.snapshot(prices.fetch(line[:price_id]), quantity: line_quantity(line[:quantity])))
        end
      end
      sale.currency = sale.line_items.first.currency
      sale.total_minor = sale.line_items.sum(&:total_minor)

      transaction(requires_new: true) { sale.save! }
      sale
    end
  end

  def self.requested_lines(lines)
    return [] unless lines.is_a?(Array)

    lines.first(MAX_LINES + 1).map do |line|
      line = line.respond_to?(:to_unsafe_h) ? line.to_unsafe_h : line.to_h
      line = line.symbolize_keys
      { price_id: line[:price_id].to_s, quantity: line.fetch(:quantity, 1) }
    end
  end

  def self.record_fingerprint(member_id:, location_id:, price_id:, requested:, occurrence_id:, quantity:, attendees:)
    group = { quantity: quantity.to_s, attendees: Array(attendees).map { _1.respond_to?(:to_unsafe_h) ? _1.to_unsafe_h : _1.to_h }.to_json }
    shape = requested ? { lines: requested.map { [ _1[:price_id], _1[:quantity].to_s ] }.to_json } : { price_id: }
    Idempotent.fingerprint(member_id:, location_id:, **shape, **(occurrence_id ? { occurrence_id: } : {}),
      **(quantity.to_i > 1 || attendees.present? ? group : {}))
  end

  def self.line_quantity(quantity) = Integer(quantity || 1, exception: false) || 0

  def self.attendee_count(quantity)
    Integer(quantity || 1, exception: false) || raise(AttendeeList::Invalid, "Choose from 1 to #{AttendeeList::MAX} spots.")
  end

  def self.record_online!(checkout:, at:)
    price = checkout.price
    sale = checkout.organization.sales.new(
      channel: "online", member: checkout.member, occurrence: checkout.occurrence, purchased_at: at,
      idempotency_key: "checkout-#{checkout.id}", request_fingerprint: Idempotent.fingerprint(checkout_id: checkout.id),
      paid_minor: 0, currency: price.currency, total_minor: price.amount_minor * checkout.quantity,
      attendees: checkout.attendees
    )
    sale.line_items.build(SaleLineItem.snapshot(price, quantity: checkout.quantity))
    sale.save!
    sale
  end

  def self.ticket_occurrence!(organization, price, occurrence_id, at:)
    unless price.product.ticket?
      raise OccurrenceRequired, "Only a ticket is sold for a time." if occurrence_id.present?

      return nil
    end
    raise OccurrenceRequired, "Choose the time this ticket is for." if occurrence_id.blank?

    occurrence = organization.occurrences.includes(:program).find_by(id: occurrence_id)
    raise OccurrenceRequired, "That time was not found." unless occurrence
    unless price.variant.benefits.any? { _1.program_scope.covers?(occurrence.program) }
      raise OccurrenceRequired, "This ticket is not for #{occurrence.program.name}."
    end
    raise Occurrence::Unavailable, "That time was cancelled." if occurrence.cancelled?
    raise Occurrence::Unavailable, "That time has already ended." if occurrence.ended?(at)

    occurrence
  end

  # WHY: Renewals lock in the agreed terms from the latest delivered period instead of current catalog pricing.
  def self.renew!(organization:, actor:, idempotency_key:, member_id:, location_id:, at: Time.current)
    fingerprint = Idempotent.fingerprint(renewal: true, member_id:, location_id:)

    with_idempotency(organization.sales, key: idempotency_key, fingerprint:) do
      member = organization.members.find_by(id: member_id)
      location = organization.locations.find_by(id: location_id)
      sale = organization.sales.new(
        member:, location:, created_by_user: actor, purchased_at: at,
        idempotency_key:, request_fingerprint: fingerprint, paid_minor: 0
      )
      sale.errors.add(:member_id, "was not found") unless member
      sale.errors.add(:location_id, "was not found") unless location
      raise ActiveRecord::RecordInvalid, sale if sale.errors.any?

      agreed = member.agreed_line_item || raise(RenewalUnavailable)
      sale.renews_line_item = agreed
      sale.currency = agreed.currency
      sale.total_minor = agreed.total_minor
      sale.line_items.build(agreed.renewal_snapshot)

      transaction(requires_new: true) { sale.save! }
      sale
    end
  end

  # WHY: Online checkouts, tickets, and renewals sell one line, and older API readers expect one line.
  def line_item = line_items.first
  def fulfillment = line_item&.fulfillment

  def renewal? = renews_line_item_id.present?
  def online? = channel == "online"
  def voided? = voided_at.present?
  def kept_minor = paid_minor - refunded_minor

  def record_refund!(**) = Refund.record!(sale: self, **)

  def void!(actor:, reason:, at: Time.current)
    transaction do
      lock!
      next [ self, false ] if voided?
      raise NotVoidable, "A fulfilled sale cannot be void. Revoke its access instead." if line_items.any?(&:fulfillment)
      raise NotVoidable, "Refund the #{kept_minor} kept on this sale before you void it." if kept_minor.positive?

      update!(voided_at: at, voided_by_user: actor, void_reason: reason.to_s.strip.presence)
      [ self, true ]
    end
  end

  def balance_minor = total_minor - paid_minor
  def paid_in_full? = balance_minor.zero?
  def fulfilled? = line_items.any? && line_items.all?(&:fulfillment)

  def payment_status
    if voided? then "void"
    elsif paid_in_full? then "paid"
    elsif paid_minor.positive? then "partially_paid"
    else "unpaid"
    end
  end

  def record_payment!(**) = Payment.record!(sale: self, **)
  def fulfill!(actor: nil, at: Time.current, early_reason: nil, line_item_ids: nil)
    chosen = line_item_ids.nil? ? line_items : line_items.select { line_item_ids.include?(_1.id) }
    raise ActiveRecord::RecordNotFound, "A chosen item is not on this sale." if line_item_ids && chosen.size != line_item_ids.uniq.size

    transaction(requires_new: true) do
      delivered = chosen.map { Fulfillment.deliver!(_1, actor:, at:, early_reason:) }
      [ delivered.first.first, delivered.any?(&:last) ]
    end
  end

  def revoke!(**)
    delivered = line_items.filter_map(&:fulfillment)
    raise Fulfillment::NotDelivered if delivered.empty?

    transaction { delivered.map { _1.revoke!(**) }.first }
  end

  def as_member_api
    {
      id:, number:, product_name: member_product_name, variant_name: (line_item.variant_name if line_items.one?), price_label: line_item.price_label, currency:, channel:,
      total_minor:, paid_minor:, balance_minor:, refunded_minor:, fulfilled: fulfilled?, purchased_at: api_time(purchased_at)
    }
  end

  def as_api
    {
      id:,
      number:,
      member: member.as_summary_api,
      location_id:,
      channel:,
      occurrence: occurrence && {
        id: occurrence.id, program_id: occurrence.program_id, program_name: occurrence.program.name,
        starts_at: api_time(occurrence.starts_at), ends_at: api_time(occurrence.ends_at)
      },
      booking_id: bookings.first&.id,
      booking_ids: bookings.map(&:id),
      attendees: AttendeeList.as_api(organization, attendees),
      currency:,
      total_minor:,
      paid_minor:,
      balance_minor:,
      payment_status:,
      fulfilled: fulfilled?,
      renewal: renewal?,
      refunded_minor:,
      voided_at: api_time(voided_at),
      void_reason:,
      refunds: refunds.map(&:as_api),
      purchased_at: api_time(purchased_at),
      line_item: line_item.as_api,
      line_items: line_items.map(&:as_api),
      payments: payments.map(&:as_api),
      fulfillment: fulfillment&.as_api
    }
  end

  private
    def member_product_name
      return line_item.product_name if line_items.one?

      line_items.map { [ _1.product_name, _1.variant_name ].compact.join(" · ") }.join(", ")
    end

    def lines_shape
      errors.add(:lines, "must include a product") if line_items.empty?
      errors.add(:lines, "can hold up to #{MAX_LINES} products") if line_items.size > MAX_LINES
      errors.add(:lines, "can hold one membership") if line_items.count(&:membership?) > 1
      errors.add(:lines, "list each price once. Change its quantity instead.") if line_items.map(&:price_id).uniq.size < line_items.size
      errors.add(:lines, "can hold a ticket only on its own") if line_items.many? && line_items.any?(&:ticket?)
      errors.add(:lines, "must share one currency") if line_items.map(&:currency).uniq.many?
      line_items.reject(&:valid?).each do |line|
        line.errors.each { errors.add(:lines, "#{line.product_name}: #{_1.full_message.downcase_first}") }
      end
    end
end
