module RuboCop
  module Cop
    module Flowfokus
      class NoServiceObjects < Base
        MSG = "Do not create service objects (app/services/ or *Service/*Interactor/*Operation/*UseCase classes). Put business rules in models or other Rails primitives (see docs/architecture.md)."

        FORBIDDEN_DIRS = %w[
          app/services/
          app/interactors/
          app/operations/
          app/use_cases/
        ].freeze

        FORBIDDEN_SUFFIXES = %w[
          Service
          Interactor
          Operation
          UseCase
        ].freeze

        def on_new_investigation
          file_path = processed_source.file_path.to_s
          return unless FORBIDDEN_DIRS.any? { |dir| file_path.include?("/#{dir}") || file_path.start_with?(dir) }

          add_global_offense(MSG)
        end

        def on_class(node)
          name = node.identifier.short_name.to_s
          return unless FORBIDDEN_SUFFIXES.any? { |suffix| name.end_with?(suffix) }

          add_offense(node.identifier, message: MSG)
        end
      end
    end
  end
end
