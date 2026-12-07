class WorkosEventJob < ApplicationJob
  queue_as :default
  discard_on ActiveJob::DeserializationError

  def perform(event)
    event.process!
  end
end
