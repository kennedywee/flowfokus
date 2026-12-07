module Webhooks
  class WorkosController < ApplicationController
    MAX_BODY_BYTES = 1.megabyte

    rescue_from Flowfokus::WorkosWebhooks::Unavailable do |error|
      render_error :service_unavailable, "webhook_not_configured", error.message
    end
    rescue_from Flowfokus::WorkosWebhooks::InvalidSignature do |error|
      render_error :bad_request, "invalid_signature", error.message
    end
    rescue_from WorkosEvent::Malformed do |error|
      render_error :bad_request, "bad_request", error.message
    end

    def create
      secret = Flowfokus::WorkosWebhooks.secret!
      # WHY: Content-Length can be absent or forged, so enforce the cap on actual bytes read from the stream.
      body = read_body
      if request.content_length.to_i > MAX_BODY_BYTES || body.bytesize > MAX_BODY_BYTES
        return render_error(:content_too_large, "payload_too_large", "The webhook body is larger than #{MAX_BODY_BYTES} bytes.")
      end

      Flowfokus::WorkosWebhooks.verify!(body, request.headers["WorkOS-Signature"], secret:)

      event, duplicate = WorkosEvent.accept!(body)
      enqueue(event) if event.status == "pending"
      render_data event.as_webhook_api(duplicate:)
    end

    private
      # WHY: Rails raw_post and request.body stop at Content-Length, so read the Rack stream up to one byte past the limit.
      def read_body
        return "".b if request.content_length.to_i > MAX_BODY_BYTES

        stream = request.body_stream
        stream.rewind if stream.respond_to?(:rewind)
        stream.read(MAX_BODY_BYTES + 1).to_s
      end

      # WHY: Event is already persisted in the ledger, so a queue error leaves it pending for workos:events:retry instead of failing the webhook.
      def enqueue(event)
        WorkosEventJob.perform_later(event)
      rescue StandardError => error
        Rails.logger.error("Could not queue WorkOS event #{event.workos_id}: #{error.class}: #{error.message}")
      end
  end
end
