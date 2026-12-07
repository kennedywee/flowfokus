class MemberLinkCode < ApplicationRecord
  include TenantOwned

  # WHY: Exclude 0/O and 1/I/L because codes are read aloud and typed by hand.
  ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ".chars.freeze
  LENGTH = 12
  LIFETIME = 7.days

  class Invalid < StandardError
    def initialize(msg = "This code is not valid or has expired. Ask the front desk for a new code.") = super
  end

  class AlreadyLinked < StandardError; end

  belongs_to :member
  belongs_to :created_by_user, class_name: "User"
  belongs_to :used_by_user, class_name: "User", optional: true
  same_organization_as :member

  scope :open, ->(at = Time.current) { where(used_at: nil).where("expires_at > ?", at) }

  def self.digest(code)
    normalized = code.to_s.upcase.gsub(/[^0-9A-Z]/, "")
    OpenSSL::HMAC.hexdigest("SHA256", Rails.application.secret_key_base, "member-link:#{normalized}")
  end

  def self.issue!(member:, actor:, at: Time.current)
    raise AlreadyLinked, "#{member.name} is already linked to a sign-in. Unlink first to issue a new code." if member.user_id

    code = Array.new(LENGTH) { ALPHABET[SecureRandom.random_number(ALPHABET.size)] }.join
    transaction do
      member.lock!
      member.link_codes.open(at).update_all(expires_at: at, updated_at: at)
      record = member.link_codes.create!(organization: member.organization, created_by_user: actor,
        code_digest: digest(code), expires_at: at + LIFETIME)
      [ record, code.scan(/.{4}/).join("-") ]
    end
  end

  # WHY: Collapse invalid, used, expired, and foreign codes into one Invalid error to prevent code probing.
  def self.redeem!(organization:, user:, code:, at: Time.current)
    transaction do
      record = organization.member_link_codes.lock.find_by(code_digest: digest(code))
      raise Invalid unless record && record.used_at.nil? && record.expires_at > at

      member = record.member.lock!
      raise AlreadyLinked, "This member record is already linked to another sign-in. Ask the front desk." if member.user_id
      if organization.members.where(user:).exists?
        raise AlreadyLinked, "Your sign-in is already linked to a member of #{organization.name}."
      end

      member.update!(user:)
      record.update!(used_at: at, used_by_user: user)
      member
    end
  rescue ActiveRecord::RecordNotUnique
    raise AlreadyLinked, "Your sign-in is already linked to a member of #{organization.name}."
  end
end
