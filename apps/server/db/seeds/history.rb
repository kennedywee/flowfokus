# WHY: A gym that has traded for a few months makes screens look real: renewals due, lapsed members,
# busy and quiet classes, sales waiting on payment. Every record goes through the model methods staff use,
# so the history obeys the same rules as live data. Days run in order, so sale numbers follow the dates.
class SeedHistory
  BANKS = %w[MBB CIMB PBB RHB HLB AMB].freeze
  CANCEL_REASONS = [ "Stuck at work.", "Feeling unwell.", "Travelling this week.", "Family dinner came up." ].freeze

  attr_reader :organization, :zone, :now, :rng

  def initialize(organization:, sellers:, front_desk:, seed: 2026)
    @organization = organization
    @sellers = sellers
    @front_desk = front_desk
    @zone = organization.time_zone
    @now = Time.current
    @rng = Random.new(seed)
    @entitlements = {}
    @agenda = Hash.new { |hash, day| hash[day] = [] }
    @regulars = []
    @ticket_buyers = []
    @pass_price = nil
  end

  def today = zone.today

  def at(days_ago, hour, minute = 0)
    day = today - days_ago
    [ zone.local(day.year, day.month, day.day, hour, minute), now - 5.minutes ].min
  end

  def some_time(days_ago) = at(days_ago, rng.rand(8..20), rng.rand(60))

  def member(name, joined_days_ago, domain: "example.com")
    email = "#{name.downcase.delete('^a-z ').split.join('.')}@#{domain}"
    organization.members.find_or_create_by!(email:) { _1.name = name }.tap do |record|
      joined(record, joined_days_ago) if record.previously_new_record?
    end
  end

  def joined(member, days_ago) = member.update_columns(created_at: at(days_ago, 10, rng.rand(60)))

  def on(time, &action) = @agenda[time.in_time_zone(zone).to_date] << [ time, action ]

  def regular(member, home:, rate:) = @regulars << [ member, rate, home ]
  def ticket_buyer(member) = @ticket_buyers << member
  def rebuys(price) = @pass_price = price

  # Buys a membership, then renews a few days before each period ends. Stops after `periods`,
  # or when the next renewal falls after today.
  def membership(member, price:, location:, from:, periods: nil)
    on(some_time(from)) do |time|
      sell(member, price:, location:, at: time)
      plan_renewal(member, location:, left: periods && periods - 1)
    end
  end

  def plan_renewal(member, location:, left:)
    return if left&.zero?

    ends = member.reload.membership.periods.live.maximum(:ends_at)
    time = (ends - rng.rand(0..3).days).in_time_zone(zone).change(hour: rng.rand(8..20), min: rng.rand(60))
    return if time > now

    on(time) do
      renew(member, location:, at: time)
      plan_renewal(member, location:, left: left && left - 1)
    end
  end

  def run
    occurrences = organization.occurrences.includes(:program).where(cancelled_at: nil).where(starts_at: ...now).order(:starts_at)
    occurrences.each { |occurrence| on(occurrence.starts_at - 90.minutes) { fill(occurrence) } }
    @agenda.keys.min.upto(today) do |day|
      list = @agenda[day]
      until list.empty?
        list.sort_by!(&:first)
        time, action = list.shift
        action.call(time)
      end
    end
    organization.occurrences.includes(:program).where(cancelled_at: nil, starts_at: now..(now + 14.days))
      .order(:starts_at).each { fill(_1) }
  end

  def sell(member, location:, at:, price: nil, lines: nil, pay: :full, method: method_for(member), fulfill: true,
    early_reason: nil, seller: seller_now)
    sale, = Sale.record!(organization:, actor: seller, idempotency_key: SecureRandom.uuid, member_id: member.id,
      location_id: location.id, price_id: price&.id, lines:, at:)
    settle(sale, at:, pay:, method:, fulfill:, early_reason:, seller:)
  end

  def renew(member, location:, at:)
    seller = seller_now
    sale, = Sale.renew!(organization:, actor: seller, idempotency_key: SecureRandom.uuid, member_id: member.id,
      location_id: location.id, at:)
    settle(sale, at:, pay: :full, method: method_for(member), fulfill: true, early_reason: nil, seller:)
  end

  def settle(sale, at:, pay:, method:, fulfill:, early_reason:, seller:)
    amount = pay == :full ? sale.balance_minor : pay.to_i
    if amount.positive?
      reference = "#{BANKS.sample(random: rng)}-#{rng.rand(100_000..999_999)}" if method == "bank_transfer"
      sale.record_payment!(actor: seller, idempotency_key: SecureRandom.uuid, amount_minor: amount, method:,
        reference:, at: at + 2.minutes)
    end
    sale.reload.fulfill!(actor: seller, at: at + 4.minutes, early_reason:) if fulfill
    @entitlements.delete(sale.member_id)
    sale.reload
  end

  private
    def seller_now = @sellers.sample(random: rng)
    def method_for(member) = member.email.sum.even? ? "cash" : "bank_transfer"

    # Books members whose passes or memberships cover the time. Past bookings end as attended,
    # no-show, or cancelled ahead.
    def fill(occurrence)
      past = occurrence.starts_at < now
      wanted = (occurrence.capacity * (past ? rng.rand(0.45..0.95) : rng.rand(0.2..0.6))).round
      booked = 0
      @regulars.shuffle(random: rng).each do |member, rate, home|
        break if booked >= wanted
        next if rng.rand > (occurrence.program.location_id == home.id ? rate : rate / 4)

        booked_at = occurrence.starts_at - rng.rand(3..72).hours
        entitlement = usable_entitlement(member, occurrence)
        if entitlement.nil? && past
          entitlement, booked_at = rebuy_pass(member, occurrence, home)
        end
        next unless entitlement

        booked_at = [ booked_at, now - rng.rand(1..48).hours ].min
        next if booked_at >= occurrence.starts_at

        booking, = Booking.book!(member:, occurrence_id: occurrence.id, entitlement_id: entitlement.id, at: booked_at)
        @entitlements.delete(member.id)
        booked += 1
        settle_booking(booking, occurrence) if past
      end
      drop_in(occurrence) if past && occurrence.program.kind == "group_class" && rng.rand < 0.35
    end

    def usable_entitlement(member, occurrence)
      @entitlements[member.id] ||= member.entitlements.program_access.live.to_a
      @entitlements[member.id].find { _1.covers_occurrence?(occurrence) && _1.usable? }
    end

    def settle_booking(booking, occurrence)
      roll = rng.rand
      if roll < 0.06
        booking.cancel!(actor: @front_desk, reason: CANCEL_REASONS.sample(random: rng),
          at: [ booking.confirmed_at + 1.hour, occurrence.starts_at - 1.hour ].max)
        @entitlements.delete(booking.member_id)
      elsif roll < 0.92
        booking.attend!(actor: @front_desk, at: occurrence.starts_at - rng.rand(0..10).minutes)
      end
    end

    def rebuy_pass(member, occurrence, home)
      return unless @pass_price && rng.rand < 0.6
      return unless member.sales.joins(:line_items).exists?(sale_line_items: { price_id: @pass_price.id })

      bought_at = occurrence.starts_at - 80.minutes
      sell(member, price: @pass_price, location: home, at: bought_at)
      [ usable_entitlement(member, occurrence), bought_at + 10.minutes ]
    end

    def drop_in(occurrence)
      price = occurrence.program.ticket_product&.prices&.where(archived_at: nil)&.order(:amount_minor)&.first
      buyer = @ticket_buyers.sample(random: rng)
      return unless price && buyer && occurrence.spots_left(occurrence.starts_at - 1.hour).positive?
      return if occurrence.bookings.live.exists?(member: buyer)

      sold_at = occurrence.starts_at - rng.rand(20..60).minutes
      seller = seller_now
      sale, = Sale.record!(organization:, actor: seller, idempotency_key: SecureRandom.uuid, member_id: buyer.id,
        location_id: occurrence.program.location_id, price_id: price.id, occurrence_id: occurrence.id, at: sold_at)
      settle(sale, at: sold_at, pay: :full, method: "cash", fulfill: true, early_reason: nil, seller:)
      sale.bookings.each { _1.attend!(actor: @front_desk, at: occurrence.starts_at - 2.minutes) }
    end
end
