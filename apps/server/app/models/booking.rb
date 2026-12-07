class Booking < ApplicationRecord
  include TenantOwned

  class NotAllowed < StandardError; end

  belongs_to :member, optional: true
  belongs_to :holder_member, class_name: "Member"
  belongs_to :occurrence
  belongs_to :entitlement, optional: true
  belongs_to :checkout, optional: true
  belongs_to :sale, optional: true
  belongs_to :booked_by_user, class_name: "User", optional: true
  belongs_to :cancelled_by_user, class_name: "User", optional: true
  belongs_to :attended_by_user, class_name: "User", optional: true
  has_one :usage, class_name: "EntitlementUsage", dependent: :restrict_with_exception
  same_organization_as :member, :holder_member, :occurrence, :entitlement, :checkout, :sale

  validates :cancel_reason, length: { maximum: 500 }
  validates :guest_name, length: { maximum: 200 }
  validate { errors.add(:base, "needs a member or a guest name") unless member.present? ^ guest_name.present? }

  scope :live, -> { where(cancelled_at: nil) }
  scope :filling, ->(at = Time.current) { live.where("bookings.confirmed_at IS NOT NULL OR bookings.held_until > ?", at) }
  scope :chronological, -> { joins(:occurrence).order("occurrences.starts_at", :id) }

  def self.book!(member:, occurrence_id:, entitlement_id:, actor: nil, at: Time.current)
    organization = member.organization
    occurrence = organization.occurrences.find_by(id: occurrence_id) || raise(ActiveRecord::RecordNotFound)

    transaction do
      occurrence.lock!
      existing = release_expired_holds!(member:, occurrence:, at:)
      if existing
        raise NotAllowed, "You already have a spot at this time." unless existing.entitlement_id == entitlement_id && existing.confirmed?

        next [ existing, false ]
      end

      entitlement = member.entitlements.lock.find_by(id: entitlement_id) ||
        raise(NotAllowed, "Choose one of your passes or memberships.")
      ensure_entitlement_covers!(entitlement, occurrence)
      occurrence.ensure_bookable!(at:)

      booking = create!(organization:, member:, holder_member: member, occurrence:, entitlement:, booked_by_user: actor, confirmed_at: at)
      booking.use_entitlement!(at:)
      [ booking, true ]
    end
  end

  def self.hold!(checkout:, at: Time.current)
    occurrence = checkout.occurrence
    occurrence.lock!
    attendees = AttendeeList.booking_attributes(checkout.organization, checkout.attendees)
    ensure_attendees_free!(occurrence, attendees, holder: checkout.member, at:)
    occurrence.ensure_bookable!(at:, spots: attendees.size)
    attendees.map do |attendee|
      create!(organization: checkout.organization, holder_member: checkout.member, occurrence:, checkout:,
        held_until: checkout.expires_at, **attendee)
    end
  end

  def self.ensure_attendees_free!(occurrence, attendees, holder:, at:)
    attendees.filter_map { _1[:member] }.each do |member|
      next unless release_expired_holds!(member:, occurrence:, at:)

      raise NotAllowed, member == holder ? "You already have a spot at this time." : "#{member.name} already has a spot at this time."
    end
  end

  def self.release_expired_holds!(member:, occurrence:, at:)
    live = occurrence.bookings.live.where(member:).lock.first
    return nil unless live
    return live unless live.held? && live.held_until <= at

    live.update!(cancelled_at: at, cancel_reason: "The checkout expired before payment.")
    nil
  end

  def self.ensure_entitlement_covers!(entitlement, occurrence)
    raise NotAllowed, "This pass or membership does not include #{occurrence.program.name} at this time." unless entitlement.covers_occurrence?(occurrence)
    raise NotAllowed, "This pass has no uses left." unless entitlement.usable?
  end

  def confirmed? = confirmed_at.present?
  def cancelled? = cancelled_at.present?
  def attended? = attended_at.present?
  def held? = confirmed_at.nil? && held_until.present?
  def from_ticket? = sale_id.present?
  def guest? = member_id.nil?
  def attendee_name = member&.name || guest_name
  def for_someone_else? = member_id != holder_member_id

  def status(at = Time.current)
    if cancelled? then "cancelled"
    elsif attended? then "attended"
    elsif confirmed? then "confirmed"
    elsif held_until > at then "held"
    else "expired"
    end
  end

  # WHY: Call inside the booking transaction so the lock holds while incrementing usage.
  def use_entitlement!(at:)
    entitlement.increment!(:used_count)
    create_usage!(organization:, entitlement:, used_at: at)
  end

  def confirm!(entitlement:, sale:, at:)
    update!(entitlement:, sale:, confirmed_at: at, held_until: nil)
    use_entitlement!(at:)
  end

  def cancel!(actor:, reason:, at: Time.current, return_use: true, by_member: false, force: false)
    reason = reason.to_s.strip.presence
    transaction do
      lock!
      next [ self, false ] if cancelled?

      unless force
        raise NotAllowed, "Give a reason." unless reason
        if by_member
          raise NotAllowed, "This time has already started. Ask the front desk." if occurrence.started?(at)
          raise NotAllowed, "Ticket bookings are changed at the front desk." if from_ticket?
        end
        raise NotAllowed, "This member already attended." if attended?
      end

      update!(cancelled_at: at, cancel_reason: reason, cancelled_by_user: actor)
      return_use!(at:) if return_use && confirmed? && !attended?
      [ self, true ]
    end
  end

  def attend!(actor:, at: Time.current)
    transaction do
      lock!
      next [ self, false ] if attended?
      raise NotAllowed, "Only a confirmed booking can be marked present." unless confirmed? && !cancelled?
      raise NotAllowed, "This time was cancelled." if occurrence.cancelled?

      update!(attended_at: at, attended_by_user: actor)
      [ self, true ]
    end
  end

  def as_api(at: Time.current)
    {
      id:, status: status(at), member: member&.as_summary_api, guest_name:, guest_email:,
      attendee_name:, holder: holder_member.as_summary_api, checkout_id:, occurrence_id:,
      program: { id: occurrence.program_id, name: occurrence.program.name, kind: occurrence.program.kind },
      starts_at: api_time(occurrence.starts_at), ends_at: api_time(occurrence.ends_at),
      entitlement: entitlement && { id: entitlement.id, name: entitlement.name },
      source: from_ticket? || checkout_id ? "ticket" : "entitlement", sale_id:,
      held_until: api_time(held_until), confirmed_at: api_time(confirmed_at),
      cancelled_at: api_time(cancelled_at), cancel_reason:, attended_at: api_time(attended_at),
      use_returned: usage&.returned_at.present? || false
    }
  end

  # WHY: Omit member, holder, and guest_email so a member view never leaks other members or guest emails.
  def as_member_api(at: Time.current)
    as_api(at:).except(:member, :holder, :guest_email).merge(
      location_name: occurrence.program.location.name, for_someone_else: for_someone_else?,
      cancellable: confirmed? && !cancelled? && !attended? && !from_ticket? && !occurrence.started?(at)
    )
  end

  private
    def return_use!(at:)
      return unless usage && usage.returned_at.nil?

      usage.update!(returned_at: at)
      entitlement.lock!
      entitlement.decrement!(:used_count)
    end
end
