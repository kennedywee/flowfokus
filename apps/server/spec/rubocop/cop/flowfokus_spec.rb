require "spec_helper"
require "rubocop"
require "rubocop/rspec/support"
require_relative "../../../lib/rubocop/flowfokus"

RSpec.describe "Flowfokus RuboCop cops" do
  include RuboCop::RSpec::ExpectOffense

  let(:config) { RuboCop::Config.new }

  describe RuboCop::Cop::Flowfokus::NoServiceObjects do
    subject(:cop) { described_class.new(config) }

    it "flags *Service, *Interactor, *Operation, and *UseCase classes" do
      expect_offense(<<~RUBY)
        class Sales::RefundService
              ^^^^^^^^^^^^^^^^^^^^ Flowfokus/NoServiceObjects: Do not create service objects (app/services/ or *Service/*Interactor/*Operation/*UseCase classes). Put business rules in models or other Rails primitives (see docs/architecture.md).
        end

        class BookingInteractor
              ^^^^^^^^^^^^^^^^^ Flowfokus/NoServiceObjects: Do not create service objects (app/services/ or *Service/*Interactor/*Operation/*UseCase classes). Put business rules in models or other Rails primitives (see docs/architecture.md).
        end

        class RenewOperation
              ^^^^^^^^^^^^^^ Flowfokus/NoServiceObjects: Do not create service objects (app/services/ or *Service/*Interactor/*Operation/*UseCase classes). Put business rules in models or other Rails primitives (see docs/architecture.md).
        end

        class CheckoutUseCase
              ^^^^^^^^^^^^^^^ Flowfokus/NoServiceObjects: Do not create service objects (app/services/ or *Service/*Interactor/*Operation/*UseCase classes). Put business rules in models or other Rails primitives (see docs/architecture.md).
        end
      RUBY
    end

    it "flags files under app/services/" do
      expect_offense(<<~RUBY, "app/services/refund_sale.rb")
        class RefundSale
        ^{} Flowfokus/NoServiceObjects: Do not create service objects (app/services/ or *Service/*Interactor/*Operation/*UseCase classes). Put business rules in models or other Rails primitives (see docs/architecture.md).
        end
      RUBY
    end

    it "allows models and lib integrations" do
      expect_no_offenses(<<~RUBY, "app/models/sale.rb")
        class Sale < ApplicationRecord
        end
      RUBY

      expect_no_offenses(<<~RUBY, "lib/flowfokus/workos_api.rb")
        module Flowfokus
          class WorkosApi
          end
        end
      RUBY
    end
  end

  describe RuboCop::Cop::Flowfokus::NoDataInSchemaMigrations do
    subject(:cop) { described_class.new(config) }

    it "flags ActiveRecord data mutations and DML execute calls inside migrations" do
      expect_offense(<<~RUBY)
        class BackfillMembers < ActiveRecord::Migration[8.1]
          def up
            Member.update_all(active: true)
            ^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^ Flowfokus/NoDataInSchemaMigrations: Do not mutate row data (update_all) inside schema migrations. Keep migrations schema-only and run data backfills through an explicit rake task or release step instead.
            Sale.delete_all
            ^^^^^^^^^^^^^^^ Flowfokus/NoDataInSchemaMigrations: Do not mutate row data (delete_all) inside schema migrations. Keep migrations schema-only and run data backfills through an explicit rake task or release step instead.
            execute "UPDATE members SET name = 'Anon'"
            ^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^ Flowfokus/NoDataInSchemaMigrations: Do not mutate row data (execute UPDATE) inside schema migrations. Keep migrations schema-only and run data backfills through an explicit rake task or release step instead.
            execute <<~SQL
            ^^^^^^^^^^^^^^ Flowfokus/NoDataInSchemaMigrations: Do not mutate row data (execute INSERT) inside schema migrations. Keep migrations schema-only and run data backfills through an explicit rake task or release step instead.
              INSERT INTO features (key) VALUES ('gym_site')
            SQL
          end
        end
      RUBY
    end

    it "allows DDL operations and Fx definitions" do
      expect_no_offenses(<<~RUBY)
        class CreateWidgets < ActiveRecord::Migration[8.1]
          def change
            create_table :widgets, id: :uuid do |t|
              t.string :name, null: false
            end
            add_column :widgets, :kind, :string
            execute "CREATE INDEX idx_widgets_name ON widgets (name)"
            execute(definition(2))
          end
        end
      RUBY
    end
  end

  describe RuboCop::Cop::Flowfokus::NoStructureSql do
    subject(:cop) { described_class.new(config) }

    it "flags schema_format = :sql and 'sql'" do
      expect_offense(<<~RUBY)
        config.active_record.schema_format = :sql
        ^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^ Flowfokus/NoStructureSql: Do not set config.active_record.schema_format to :sql. Keep db/schema.rb and dump functions or triggers with Fx (see docs/architecture.md).
        config.active_record.schema_format = "sql"
        ^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^ Flowfokus/NoStructureSql: Do not set config.active_record.schema_format to :sql. Keep db/schema.rb and dump functions or triggers with Fx (see docs/architecture.md).
      RUBY
    end

    it "allows :ruby schema format" do
      expect_no_offenses(<<~RUBY)
        config.active_record.schema_format = :ruby
      RUBY
    end
  end

  describe RuboCop::Cop::Flowfokus::NoComments do
    subject(:cop) { described_class.new(config) }

    it "flags explanatory comments and TODO comments" do
      expect_offense(<<~RUBY)
        # Fetch the member
        ^^^^^^^^^^^^^^^^^^ Flowfokus/NoComments: Do not write comments in code. Express intent through naming or commit/PR messages. Only machine directives and `WHY:` comments are allowed.
        def find_member
          # TODO: optimize
          ^^^^^^^^^^^^^^^^ Flowfokus/NoComments: Do not write comments in code. Express intent through naming or commit/PR messages. Only machine directives and `WHY:` comments are allowed.
          true
        end
      RUBY
    end

    it "allows machine directives and WHY comments" do
      expect_no_offenses(<<~RUBY)
        #!/usr/bin/env ruby
        # frozen_string_literal: true

        # WHY: WorkOS omits email on deleted tombstones
        # rubocop:disable Metrics/MethodLength
        def sync
          true
        end
        # rubocop:enable Metrics/MethodLength
      RUBY
    end
  end

  describe RuboCop::Cop::Flowfokus::TenantScope do
    subject(:cop) { described_class.new(config) }

    it "flags bare queries on tenant-owned models" do
      expect_offense(<<~RUBY)
        class Staff::MembersController < Staff::BaseController
          def show
            Member.find(params[:id])
            ^^^^^^^^^^^^^^^^^^^^^^^^ Flowfokus/TenantScope: Do not query tenant-owned model `Member` directly with `.find` in staff or member controllers. Start from `current_organization`, `Current.organization`, or `Current.member` instead.
            Sale.where(member_id: params[:id])
            ^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^ Flowfokus/TenantScope: Do not query tenant-owned model `Sale` directly with `.where` in staff or member controllers. Start from `current_organization`, `Current.organization`, or `Current.member` instead.
            ::Booking.find_by!(id: params[:booking_id])
            ^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^ Flowfokus/TenantScope: Do not query tenant-owned model `Booking` directly with `.find_by!` in staff or member controllers. Start from `current_organization`, `Current.organization`, or `Current.member` instead.
          end
        end
      RUBY
    end

    it "allows organization-scoped queries, domain actions, and global models" do
      expect_no_offenses(<<~RUBY)
        class Staff::MembersController < Staff::BaseController
          def show
            current_organization.members.find(params[:id])
            Current.organization.occurrences.joins(:program).merge(Program.published).find(params[:id])
            Current.member.held_bookings.find(params[:id])
            Organization.find_by(workos_id: params[:org_id])
            User.exists?(workos_id: params[:user_id])
            Sale.record!(organization: current_organization)
          end
        end
      RUBY
    end

    it "covers every model that includes TenantOwned" do
      models_dir = File.expand_path("../../../app/models", __dir__)
      tenant_owned_files = Dir.glob(File.join(models_dir, "*.rb")).select do |path|
        File.read(path).match?(/^\s*include\s+TenantOwned\b/)
      end
      expected_names = tenant_owned_files.map do |path|
        File.basename(path, ".rb").split("_").map(&:capitalize).join
      end.sort

      expect(described_class::TENANT_OWNED_MODELS).to match_array(expected_names)
    end
  end
end
