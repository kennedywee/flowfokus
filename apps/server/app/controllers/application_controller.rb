class ApplicationController < ActionController::API
  include ErrorResponses

  wrap_parameters false

  # WHY: Per-process counters keep rate limiting self-contained while Cloudflare rate limits act as the outer defense.
  RATE_LIMIT_STORE = ActiveSupport::Cache::MemoryStore.new

  after_action :prevent_caching

  def self.limit_requests(to:, within:, **)
    rate_limit(to:, within:, by: -> { client_ip }, store: RATE_LIMIT_STORE, **,
      with: -> { render_error :too_many_requests, "rate_limited", "Too many requests. Try again in a minute." })
  end

  private
    def client_ip = request.env[Flowfokus::WorkerRequest::CLIENT_IP] || request.remote_ip

    def render_data(data, status: :ok)
      render json: { data: }, status:
    end

    def prevent_caching
      response.headers["Cache-Control"] = "private, no-store"
    end
end
