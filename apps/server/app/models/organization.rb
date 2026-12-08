class Organization < ApplicationRecord
  include WorkosSynced

  RESERVED_SLUGS = %w[
    admin api app auth billing blog components dashboard docs help login logout
    mail portal signin signout signup sso static status support www
  ].freeze
  SLUG_FORMAT = /\A[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\z/

  has_many :organization_memberships, dependent: :restrict_with_exception
  has_many :locations, -> { order(:name) }, dependent: :restrict_with_exception
  has_many :members, dependent: :restrict_with_exception
  has_many :products, -> { order(:position, :name) }, dependent: :restrict_with_exception
  has_many :prices, dependent: :restrict_with_exception
  has_many :product_variants, dependent: :restrict_with_exception
  has_many :sales, dependent: :restrict_with_exception
  has_many :payments, dependent: :restrict_with_exception
  has_many :refunds, dependent: :restrict_with_exception
  has_many :memberships, dependent: :restrict_with_exception
  has_many :membership_periods, dependent: :restrict_with_exception
  has_many :entitlements, dependent: :restrict_with_exception
  has_many :member_link_codes, dependent: :restrict_with_exception
  has_many :programs, dependent: :restrict_with_exception
  has_many :occurrences, dependent: :restrict_with_exception
  has_many :bookings, dependent: :restrict_with_exception
  has_many :checkouts, dependent: :restrict_with_exception
  has_many :features, dependent: :restrict_with_exception

  scope :published, -> { where(published: true) }
  scope :linked_to_workos, -> { live.where.not(workos_id: nil) }
  scope :with_feature, ->(key) { where(id: Feature.in_effect.where(key: key.to_s).select(:organization_id)) }

  normalizes :slug, with: ->(slug) { slug.strip.downcase }
  validates :name, presence: true
  validates :slug, presence: true, uniqueness: true, format: { with: SLUG_FORMAT },
    exclusion: { in: RESERVED_SLUGS, message: "is reserved" }
  validates :currency, format: { with: /\A[A-Z]{3}\z/ }
  validate :timezone_known

  SALE_NUMBER_AFFIX = %r{\A[A-Za-z0-9#/._-]{0,12}\z}
  MAX_SALE_NUMBER = 999_999_999

  normalizes :sale_number_prefix, :sale_number_suffix, with: ->(affix) { affix.to_s.strip }
  validates :sale_number_prefix, :sale_number_suffix,
    format: { with: SALE_NUMBER_AFFIX, message: "can use up to 12 letters, digits, and # / . _ -" }
  validates :next_sale_number, numericality: { only_integer: true, greater_than_or_equal_to: 1, less_than_or_equal_to: MAX_SALE_NUMBER }
  validate :next_sale_number_only_rises, on: :update

  def sale_number_for(sequence) = "#{sale_number_prefix}#{sequence}#{sale_number_suffix}"

  # WHY: The lock makes the "only rises" check see sales numbered while the form was open.
  def update_settings!(attributes)
    with_lock { update!(attributes) }
  end

  # WHY: The row lock makes two desks selling at once take different numbers; a rolled-back sale returns its number.
  # WHY: A prefix or suffix change can make a new sequence print as an old number, so those are skipped.
  def take_sale_number!
    lock!
    sequence = next_sale_number
    sequence += 1 while sequence <= MAX_SALE_NUMBER && sales.exists?(number: sale_number_for(sequence))
    if sequence > MAX_SALE_NUMBER
      errors.add(:next_sale_number, "has run out. Sale numbers end at #{MAX_SALE_NUMBER}.")
      raise ActiveRecord::RecordInvalid, self
    end
    update_columns(next_sale_number: sequence + 1)
    [ sequence, sale_number_for(sequence) ]
  end

  def self.find_by_slug(slug)
    slug = slug.to_s.strip.downcase
    return nil unless SLUG_FORMAT.match?(slug)

    find_by(slug:)
  end

  def time_zone = ActiveSupport::TimeZone[timezone]

  def feature?(key) = features.in_effect.exists?(key: key.to_s)

  def feature_list
    saved = features.index_by(&:key)
    Feature::LIST.keys.map { |key| saved[key] || Feature.new(organization: self, key:) }
  end

  def change_feature!(key, state:)
    raise ActiveRecord::RecordNotFound unless Feature.known?(key)

    transaction do
      feature = features.lock.find_or_initialize_by(key: key.to_s)
      feature.update!(state:)
      feature
    end
  rescue ActiveRecord::RecordNotUnique
    retry
  end

  def turn_labs_feature!(key, enabled:)
    transaction do
      feature = features.where(state: "labs").lock.find_by!(key: key.to_s)
      feature.update!(enabled:)
      feature
    end
  end

  # WHY: Sync never creates organizations or overwrites slug, currency, timezone, or published; deletions tombstone memberships while keeping workos_id so nothing can relink it.
  def self.sync_from_workos!(data, deleted: false, at: Time.current, authoritative: false)
    workos_id = WorkosSynced.id!(data)
    version = WorkosSynced.time(data["updated_at"]) || at
    organization = lock(WorkosSynced::EXCLUSIVE).find_by(workos_id:)
    return :organization_not_linked unless organization

    if deleted
      return :already_deleted if organization.workos_deleted?

      organization.update!(workos_deleted_at: at, workos_updated_at: [ version, organization.workos_updated_at ].compact.max)
      organization.organization_memberships.live.order(:id).lock.to_a.each { _1.tombstone!(at:) }
      return :deleted
    end

    return :deleted_remotely if organization.workos_deleted?
    return :stale if organization.stale_workos_version?(version)

    same_version = organization.same_workos_version?(version)
    name = data["name"].to_s.strip
    organization.name = name if name.present?
    organization.workos_updated_at = version
    return :unchanged unless organization.changed?
    return :version_conflict if same_version && !authoritative

    organization.save!
    :updated
  end

  # WHY: Read everything from WorkOS before opening the write transaction so a partial or failed fetch never mutates local state.
  def reconcile_with_workos!(api: Flowfokus::WorkosApi.from_env, at: Time.current)
    raise ArgumentError, "#{slug} has no WorkOS organization ID." if workos_id.blank?

    summary = Hash.new(0)
    begin
      remote = WorkosSynced.fetched!(api.organization(workos_id), workos_id)
    rescue Flowfokus::WorkosApi::NotFound
      transaction { summary[:"organization_#{self.class.sync_from_workos!({ "id" => workos_id }, deleted: true, at:)}"] += 1 }
      return summary
    end

    memberships = api.organization_memberships(workos_id)
    foreign = memberships.reject { _1["organization_id"] == workos_id }
    summary[:membership_wrong_organization] += foreign.size if foreign.any?
    memberships -= foreign
    users = api.organization_users(workos_id).index_by { WorkosSynced.id!(_1) }

    # WHY: WorkOS deletes a user's memberships with the user, so a missed user.deleted leaves no list entry; fetch by ID to catch it.
    known = User.live.where(id: organization_memberships.select(:user_id)).pluck(:workos_id)
    deleted_user_ids = []
    (memberships.map { WorkosSynced.id!(_1, "user_id") } | known).sort.each do |user_id|
      next if users.key?(user_id)

      users[user_id] = WorkosSynced.fetched!(api.user(user_id), user_id)
    rescue Flowfokus::WorkosApi::NotFound
      deleted_user_ids << user_id
    end

    transaction do
      lock!(WorkosSynced::EXCLUSIVE)
      summary[:"organization_#{self.class.sync_from_workos!(remote, at:, authoritative: true)}"] += 1

      # WHY: Lock in WorkosSynced order (users, then memberships) before writes so concurrent webhooks cannot deadlock.
      user_ids = (users.keys + deleted_user_ids).sort
      User.where(workos_id: user_ids).order(:workos_id).lock(WorkosSynced::EXCLUSIVE).load
      OrganizationMembership.live.where(organization: self)
        .or(OrganizationMembership.live.where(user: User.where(workos_id: deleted_user_ids)))
        .order(:id).lock.load

      user_ids.each do |user_id|
        outcome = if users.key?(user_id)
          User.sync_from_workos!(users[user_id], at:, authoritative: true)
        else
          User.sync_from_workos!({ "id" => user_id }, deleted: true, at:)
        end
        summary[:"user_#{outcome}"] += 1
      end

      remote_ids = memberships.map { WorkosSynced.id!(_1) }
      remote_user_ids = memberships.map { _1["user_id"] }
      # WHY: Skip memberships a webhook updated after this fetch started so reconciliation never overwrites newer state.
      organization_memberships.live.includes(:user).order(:id).each do |membership|
        listed = membership.workos_id ? remote_ids.include?(membership.workos_id) : remote_user_ids.include?(membership.user.workos_id)
        next if listed || (membership.synced_at && membership.synced_at >= at)

        membership.tombstone!(at:)
        summary[:membership_deleted] += 1
      end

      memberships.each do |data|
        summary[:"membership_#{OrganizationMembership.sync_from_workos!(data, at:, authoritative: true)}"] += 1
      end

      update!(workos_synced_at: at)
    end
    summary
  end

  def as_public_api
    {
      slug:, name:, timezone:, currency:, online_payments: Flowfokus::Payments.enabled?,
      locations: locations.map { |location| { name: location.name, address: location.address } }
    }
  end

  def as_staff_api(user:, permissions:, demo:)
    {
      id:, slug:, name:, timezone:, currency:, published:,
      sale_number_prefix:, sale_number_suffix:, next_sale_number:,
      locations: locations.map(&:as_api),
      features: feature_list.select(&:in_effect?).map(&:key),
      labs: feature_list.select(&:labs?).map(&:as_labs_api),
      actor: { name: user.name, email: user.email, demo: demo, permissions: permissions }
    }
  end

  private
    def next_sale_number_only_rises
      return unless will_save_change_to_next_sale_number? && next_sale_number.to_i < next_sale_number_in_database.to_i

      errors.add(:next_sale_number, "can only go up. Sales up to #{next_sale_number_in_database - 1} already have numbers.")
    end

    def timezone_known
      errors.add(:timezone, "is not a known time zone") unless time_zone
    end
end
