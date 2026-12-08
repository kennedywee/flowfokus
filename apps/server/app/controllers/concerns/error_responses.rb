module ErrorResponses
  extend ActiveSupport::Concern

  class RequestError < StandardError
    attr_reader :status, :code, :details

    def initialize(status, code, message, details: nil)
      super(message)
      @status, @code, @details = status, code, details
    end
  end

  included do
    rescue_from StandardError, with: :render_internal_error
    rescue_from ActiveRecord::ConnectionNotEstablished, ActiveRecord::DatabaseConnectionError do
      render_error :service_unavailable, "database_unavailable", "The database is not available."
    end
    rescue_from RequestError do |error|
      render_error error.status, error.code, error.message, details: error.details
    end
    rescue_from ActionDispatch::Http::Parameters::ParseError do
      render_error :bad_request, "bad_request", "The request body is not valid JSON."
    end
    rescue_from ActionController::ParameterMissing, ActionController::BadRequest do |error|
      render_error :bad_request, "bad_request", error.message
    end
    rescue_from ActiveRecord::RecordNotFound do
      render_error :not_found, "not_found", "The record was not found."
    end
    rescue_from ActiveRecord::RecordInvalid do |error|
      render_validation_error error.record
    end
    rescue_from Idempotent::KeyReused do |error|
      render_error :conflict, "idempotency_key_reused", error.message
    end
    rescue_from Sale::PriceUnavailable do |error|
      render_error :unprocessable_content, "price_unavailable", error.message
    end
    rescue_from Sale::RenewalUnavailable do |error|
      render_error :unprocessable_content, "renewal_unavailable", error.message
    end
    rescue_from Sale::Voided do |error|
      render_error :unprocessable_content, "sale_voided", error.message
    end
    rescue_from Sale::NotVoidable do |error|
      render_error :unprocessable_content, "sale_not_voidable", error.message
    end
    rescue_from Refund::ExceedsPayment do |error|
      render_error :unprocessable_content, "refund_exceeds_payment", error.message
    end
    rescue_from Fulfillment::NotDelivered do |error|
      render_error :unprocessable_content, "sale_not_delivered", error.message
    end
    rescue_from MemberLinkCode::Invalid do |error|
      render_error :unprocessable_content, "link_code_invalid", error.message
    end
    rescue_from MemberLinkCode::AlreadyLinked do |error|
      render_error :unprocessable_content, "member_already_linked", error.message
    end
    rescue_from Team::Refused do |error|
      render_error :unprocessable_content, "staff_change_refused", error.message
    end
    rescue_from Flowfokus::WorkosApi::Rejected do |error|
      render_error :unprocessable_content, "workos_rejected", error.message
    end
    rescue_from Flowfokus::WorkosApi::Unavailable, Flowfokus::WorkosApi::Error do |error|
      Rails.logger.warn("WorkOS call failed: #{error.class}: #{error.message}")
      render_error :service_unavailable, "workos_unavailable", "WorkOS is not available. Try again in a moment."
    end
    rescue_from ProductVariant::LastLiveVariant do |error|
      render_error :unprocessable_content, "last_variant", error.message
    end
    rescue_from Payment::Overpayment do |error|
      render_error :unprocessable_content, "overpayment", error.message
    end
    rescue_from Fulfillment::SaleNotPaid do |error|
      render_error :unprocessable_content, "sale_not_paid", error.message
    end
    rescue_from Program::InvalidSchedule do |error|
      render_error :unprocessable_content, "schedule_invalid", error.message
    end
    rescue_from Occurrence::Full do |error|
      render_error :unprocessable_content, "occurrence_full", error.message
    end
    rescue_from Occurrence::Unavailable do |error|
      render_error :unprocessable_content, "occurrence_unavailable", error.message
    end
    rescue_from Booking::NotAllowed do |error|
      render_error :unprocessable_content, "booking_not_allowed", error.message
    end
    rescue_from Sale::OccurrenceRequired do |error|
      render_error :unprocessable_content, "occurrence_required", error.message
    end
    rescue_from AttendeeList::Invalid do |error|
      render_error :unprocessable_content, "attendees_invalid", error.message
    end
    rescue_from Checkout::Closed do |error|
      render_error :unprocessable_content, "checkout_closed", error.message
    end
    rescue_from Flowfokus::Payments::NotConfigured do |error|
      render_error :service_unavailable, "payments_unavailable", error.message
    end
  end

  private
    def render_error(status, code, message, details: nil)
      error = { code:, message: }
      error[:details] = details if details.present?
      render json: { error: }, status:
    end

    def render_validation_error(record)
      details = record.errors.group_by_attribute.to_h do |attribute, errors|
        [ attribute.to_s.sub(/\Apayment_method\z/, "method"), errors.map(&:message) ]
      end
      render_error :unprocessable_content, "validation_failed", "#{record.class.model_name.human} is invalid.", details:
    end

    def render_internal_error(error)
      raise error if Rails.env.local? && !Rails.env.test?

      Rails.logger.error("#{error.class}: #{error.message}\n#{error.backtrace&.first(10)&.join("\n")}")
      render json: { error: { code: "internal_error", message: "Something went wrong." } }, status: :internal_server_error
    end
end
