module RuboCop
  module Cop
    module Flowfokus
      class NoStructureSql < Base
        MSG = "Do not set config.active_record.schema_format to :sql. Keep db/schema.rb and dump functions or triggers with Fx (see docs/architecture.md)."

        def on_send(node)
          return unless node.method_name == :schema_format=

          arg = node.first_argument
          return unless arg

          sql_format = (arg.sym_type? && arg.value == :sql) ||
            (arg.str_type? && arg.value.casecmp?("sql"))
          return unless sql_format

          add_offense(node)
        end
      end
    end
  end
end
