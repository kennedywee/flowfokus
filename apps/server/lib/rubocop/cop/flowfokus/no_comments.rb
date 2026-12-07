module RuboCop
  module Cop
    module Flowfokus
      class NoComments < Base
        MSG = "Do not write comments in code. Express intent through naming or commit/PR messages. Only machine directives and `WHY:` comments are allowed."
        INLINE_DISABLE_MSG = "Do not disable RuboCop inline. Fix the offense or adjust apps/server/.rubocop.yml instead."

        INLINE_DISABLE_PATTERN = /\A#\s*rubocop:(?:disable|enable|todo)\b/i

        ALLOWED_PATTERNS = [
          /\A#!/,
          /\A#\s*(?:frozen_string_literal|encoding|coding|warn_indent|shareable_constant_value|typed|rbs_inline):/i,
          /\A#\s*WHY:\s*\S/
        ].freeze

        def on_new_investigation
          processed_source.comments.each do |comment|
            if INLINE_DISABLE_PATTERN.match?(comment.text)
              add_offense(comment, message: INLINE_DISABLE_MSG)
              next
            end
            next if ALLOWED_PATTERNS.any? { |pattern| pattern.match?(comment.text) }

            add_offense(comment)
          end
        end
      end
    end
  end
end
