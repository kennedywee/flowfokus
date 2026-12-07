module Flowfokus
  module Payments
    class NotConfigured < StandardError
      def initialize(msg = "Online payment is not available at this gym yet. Book and pay at the front desk.") = super
    end
    class ProductionError < StandardError; end

    ENABLE_VARIABLE = "FLOWFOKUS_TEST_PAYMENTS".freeze
    ALLOWED_ENVIRONMENTS = %w[development test].freeze

    class TestProvider
      NAME = "test".freeze

      def name = NAME
      def new_reference = "test_#{SecureRandom.hex(12)}"
      # WHY: The gym site renders its own local test payment page so there is no external URL.
      def payment_url(_checkout) = nil
    end

    module_function

    def test_requested?(env: ENV) = env[ENABLE_VARIABLE].to_s.strip.downcase == "true"

    def verify_environment!(env: ENV, rails_env: Rails.env)
      return unless test_requested?(env:)
      return if ALLOWED_ENVIRONMENTS.include?(rails_env.to_s)

      raise ProductionError, "#{ENABLE_VARIABLE}=true is not allowed in #{rails_env}. Test payments are local-only."
    end

    def provider(env: ENV, rails_env: Rails.env)
      return nil unless test_requested?(env:)

      verify_environment!(env:, rails_env:)
      TestProvider.new
    end

    def provider!(**) = provider(**) || raise(NotConfigured)
    def enabled?(**) = !provider(**).nil?
    def test_provider?(name) = name == TestProvider::NAME
  end
end
