module Authentication
  extend ActiveSupport::Concern

  private
    def bearer_token
      scheme, token = request.authorization.to_s.split(" ", 2)
      token.to_s.strip if scheme&.casecmp?("Bearer") && token.present?
    end

    def verified_claims!
      token = bearer_token
      fail_auth! :unauthorized, "unauthenticated", "Send Authorization: Bearer <token>." unless token

      if (claims = Flowfokus::DemoIdentity.claims_for(token))
        claims
      elsif Flowfokus::WorkosTokens.configured?
        Flowfokus::WorkosTokens.verify!(token)
      elsif Flowfokus::DemoIdentity.enabled?
        fail_auth! :unauthorized, "invalid_token", "The Bearer token is not valid."
      else
        fail_auth! :service_unavailable, "auth_not_configured",
          "Authentication is not configured. Set up WorkOS, or set FLOWFOKUS_DEMO_MODE=true in local development."
      end
    rescue Flowfokus::WorkosTokens::Invalid => error
      fail_auth! :unauthorized, "invalid_token", error.message
    rescue Flowfokus::WorkosTokens::Unavailable => error
      fail_auth! :service_unavailable, "auth_unavailable", error.message
    rescue Flowfokus::DemoIdentity::ProductionError, Flowfokus::DemoIdentity::TokenError => error
      # WHY: Boot already refuses unsafe demo settings; fail closed on requests too in case env mutates at runtime.
      fail_auth! :service_unavailable, "auth_not_configured", error.message
    end

    def fail_auth!(status, code, message)
      raise ErrorResponses::RequestError.new(status, code, message)
    end

    def user_for!(claims)
      user = User.find_by(workos_id: claims.user_workos_id) ||
        fail_auth!(:service_unavailable, "auth_unavailable",
          claims.demo? ? "The demo user is missing. Run bin/rails db:seed." :
            "This WorkOS user has no local record yet. Run bin/rails workos:reconcile, or bin/rails db:seed locally.")
      # WHY: WorkOS deletes identities out-of-band, so an unexpired JWT must still be rejected once synced.
      fail_auth!(:unauthorized, "invalid_token", "This WorkOS user was deleted.") if user.workos_deleted?

      user
    end
end
