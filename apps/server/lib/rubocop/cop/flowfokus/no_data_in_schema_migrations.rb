module RuboCop
  module Cop
    module Flowfokus
      class NoDataInSchemaMigrations < Base
        MSG = "Do not mutate row data (%<action>s) inside schema migrations. Keep migrations schema-only and run data backfills through an explicit rake task or release step instead."

        DATA_MUTATION_METHODS = %i[
          update_all
          delete_all
          destroy_all
          find_each
          in_batches
          upsert_all
          insert_all
          insert
          insert!
          upsert
          create
          create!
          update
          update!
          destroy
          destroy!
        ].freeze

        EXEC_METHODS = %i[exec_update exec_delete exec_insert].freeze
        RAW_SQL_METHODS = %i[execute exec_query].freeze
        DATA_SQL_PATTERN = /\A\s*(?:(?:--[^\n]*\n|\/\*[\s\S]*?\*\/)\s*)*(INSERT|UPDATE|DELETE|TRUNCATE)\b/i

        def on_send(node)
          if DATA_MUTATION_METHODS.include?(node.method_name) && !node.receiver.nil?
            add_offense(node, message: format(MSG, action: node.method_name))
            return
          end

          if EXEC_METHODS.include?(node.method_name)
            add_offense(node, message: format(MSG, action: node.method_name))
            return
          end

          return unless RAW_SQL_METHODS.include?(node.method_name)

          sql = static_sql(node.first_argument)
          return unless sql

          match = DATA_SQL_PATTERN.match(sql)
          return unless match

          add_offense(node, message: format(MSG, action: "#{node.method_name} #{match[1].upcase}"))
        end

        private

        def static_sql(arg)
          return nil unless arg

          case arg.type
          when :str
            arg.value.to_s
          when :dstr
            arg.children.filter_map { |child| child.str_type? ? child.value : nil }.join
          end
        end
      end
    end
  end
end
