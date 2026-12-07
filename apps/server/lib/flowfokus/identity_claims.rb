module Flowfokus
  IdentityClaims = Data.define(:user_workos_id, :organization_workos_id, :permissions, :demo, :role) do
    def initialize(role: nil, **claims) = super(role:, **claims)

    def demo? = demo
  end
end
