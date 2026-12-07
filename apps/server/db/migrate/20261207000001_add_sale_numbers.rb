# Each sale gets a number from its organization's running counter. The sale
# stores the formatted number when it is created, so a later prefix or suffix
# change never renumbers old sales.
class AddSaleNumbers < ActiveRecord::Migration[8.1]
  AFFIX = "'^[A-Za-z0-9#/._-]{0,12}$'"

  def change
    change_table :organizations, bulk: true do |t|
      t.string :sale_number_prefix, null: false, default: "#"
      t.string :sale_number_suffix, null: false, default: ""
      t.integer :next_sale_number, null: false, default: 1001
      t.check_constraint "sale_number_prefix ~ #{AFFIX}", name: "organizations_sale_number_prefix_format"
      t.check_constraint "sale_number_suffix ~ #{AFFIX}", name: "organizations_sale_number_suffix_format"
      t.check_constraint "next_sale_number BETWEEN 1 AND 1000000000", name: "organizations_next_sale_number_range"
    end

    change_table :sales, bulk: true do |t|
      t.integer :number_sequence, null: false
      t.string :number, null: false
      t.index %i[organization_id number_sequence], unique: true
      t.index %i[organization_id number], unique: true
      t.check_constraint "number_sequence >= 1", name: "sales_number_sequence_positive"
    end
  end
end
