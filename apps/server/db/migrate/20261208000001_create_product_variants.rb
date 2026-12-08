# A product has variants. Each variant owns its benefits and prices.
#
# WHY: The previous server still inserts prices and benefits without a
# variant during a release, so the columns stay nullable and an insert
# trigger puts such a row on the product's first live variant. A later
# release can make them NOT NULL.
class CreateProductVariants < ActiveRecord::Migration[8.1]
  def up
    create_table :product_variants, id: :uuid do |t|
      t.uuid :organization_id, null: false
      t.uuid :product_id, null: false
      t.string :name
      t.integer :position, null: false, default: 0
      t.datetime :archived_at
      t.timestamps
      t.index [ :id, :organization_id ], unique: true
      t.index [ :id, :product_id, :organization_id ], unique: true
      t.index [ :product_id, :position ]
      t.index "product_id, lower((name)::text)", unique: true, where: "archived_at IS NULL AND name IS NOT NULL",
        name: "index_product_variants_on_live_name"
      t.check_constraint "name IS NULL OR length(btrim(name)) > 0", name: "product_variants_name_present"
    end
    add_foreign_key :product_variants, :organizations
    add_foreign_key :product_variants, :products, column: [ :product_id, :organization_id ], primary_key: [ :id, :organization_id ]

    add_column :prices, :variant_id, :uuid
    add_column :product_benefits, :variant_id, :uuid
    add_column :sale_line_items, :variant_id, :uuid
    add_column :sale_line_items, :variant_name, :string
    add_index :prices, :variant_id
    add_index :product_benefits, :variant_id

    execute <<~SQL
      INSERT INTO product_variants (organization_id, product_id, position, created_at, updated_at)
        SELECT organization_id, id, 0, now(), now() FROM products;
      UPDATE prices SET variant_id = v.id FROM product_variants v WHERE v.product_id = prices.product_id;
      UPDATE product_benefits SET variant_id = v.id FROM product_variants v WHERE v.product_id = product_benefits.product_id;
    SQL

    add_foreign_key :prices, :product_variants, column: [ :variant_id, :product_id, :organization_id ],
      primary_key: [ :id, :product_id, :organization_id ]
    add_foreign_key :product_benefits, :product_variants, column: [ :variant_id, :product_id, :organization_id ],
      primary_key: [ :id, :product_id, :organization_id ]
    add_foreign_key :sale_line_items, :product_variants, column: [ :variant_id, :product_id, :organization_id ],
      primary_key: [ :id, :product_id, :organization_id ]

    create_function :assign_product_variant
    create_trigger :prices_assign_variant, on: :prices
    create_trigger :product_benefits_assign_variant, on: :product_benefits
    execute function_definition(:prevent_price_term_changes, 2)
  end

  def down
    execute function_definition(:prevent_price_term_changes, 1)
    drop_trigger :product_benefits_assign_variant, on: :product_benefits
    drop_trigger :prices_assign_variant, on: :prices
    drop_function :assign_product_variant
    remove_foreign_key :sale_line_items, :product_variants
    remove_foreign_key :product_benefits, :product_variants
    remove_foreign_key :prices, :product_variants
    remove_column :sale_line_items, :variant_name
    remove_column :sale_line_items, :variant_id
    remove_column :product_benefits, :variant_id
    remove_column :prices, :variant_id
    drop_table :product_variants
  end

  private
    # WHY: Fx's update_function drops the function first, which the price trigger depends on.
    def function_definition(name, version)
      Rails.root.join("db/functions/#{name}_v#{format('%02d', version)}.sql").read
    end
end
