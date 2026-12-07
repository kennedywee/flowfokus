module Staff
  class TeamController < BaseController
    include TeamAccess

    def show = render_team
  end
end
