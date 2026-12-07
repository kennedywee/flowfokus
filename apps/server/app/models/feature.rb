class Feature < ApplicationRecord
  include TenantOwned

  LIST = {
    "gym_site" => {
      name: "Gym site",
      description: "Public pages, the shop, and the member area at the gym's own address."
    }
  }.freeze
  STATES = %w[ off labs on ].freeze

  scope :in_effect, -> { where(state: "on").or(where(state: "labs", enabled: true)) }

  validates :key, inclusion: { in: LIST.keys }
  validates :state, inclusion: { in: STATES }
  # WHY: Leaving Labs resets enabled so returning a feature to Labs starts turned off.
  before_validation { self.enabled = false unless labs? }

  def self.known?(key) = LIST.key?(key.to_s)

  def labs? = state == "labs"
  def in_effect? = state == "on" || (labs? && enabled?)

  def name = LIST.dig(key, :name)
  def description = LIST.dig(key, :description)

  def as_api
    { key:, name:, description:, state:, enabled:, in_effect: in_effect? }
  end

  def as_labs_api
    { key:, name:, description:, enabled: }
  end
end
