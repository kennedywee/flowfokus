require "rails_helper"

RSpec.describe "Product variants" do
  let!(:bangsar) { create_location(chainsaw, name: "Bangsar") }
  let(:member) { create_member(chainsaw) }
  let(:body) do
    {
      name: "Unlimited", published: true,
      variants: [
        { name: "Gym only", benefits: [ { name: "Gym access" } ] },
        { name: "Gym and classes", benefits: [ { name: "Gym access" }, { name: "Classes", kind: "program_access", usage_limit: 8 } ] }
      ]
    }
  end

  before { demo_user }

  def create_product
    api :post, "/staff/products", body: body
    data
  end

  def add_price(product, variant, label:, amount_minor:)
    api :post, "/staff/products/#{product['id']}/prices",
      body: { variant_id: variant["id"], label:, amount_minor:, duration_days: 30 }
    data
  end

  it "creates named variants, each with its own benefits and prices" do
    product = create_product
    expect(response).to have_http_status(:created)
    gym, classes = product["variants"]
    expect(product["variants"].map { _1["name"] }).to eq([ "Gym only", "Gym and classes" ])
    expect(classes["benefits"].map { _1["name"] }).to eq([ "Gym access", "Classes" ])
    expect(product["benefits"].map { _1["name"] }).to eq([ "Gym access" ])

    add_price(product, gym, label: "Monthly", amount_minor: 9_000)
    product = add_price(product, classes, label: "Monthly", amount_minor: 15_000)

    expect(response).to have_http_status(:created)
    expect(product["variants"].map { |variant| variant["prices"].map { _1["amount_minor"] } }).to eq([ [ 9_000 ], [ 15_000 ] ])
    expect(product["prices"].map { _1["variant_id"] }).to eq([ gym["id"], classes["id"] ])
  end

  it "creates each variant with its price in one request" do
    api :post, "/staff/products", body: body.merge(variants: [
      { name: "Monthly", benefits: [ { name: "Gym access" } ], price: { label: "30 days", amount_minor: 12_000, duration_days: 30 } },
      { name: "Quarterly", benefits: [ { name: "Gym access" } ], price: { amount_minor: 33_000, duration_days: 90 } }
    ])

    expect(response).to have_http_status(:created)
    expect(data["variants"].map { |variant| variant["prices"].map { _1.slice("label", "amount_minor", "duration_days", "available") } }).to eq([
      [ { "label" => "30 days", "amount_minor" => 12_000, "duration_days" => 30, "available" => true } ],
      [ { "label" => "90 days", "amount_minor" => 33_000, "duration_days" => 90, "available" => true } ]
    ])
  end

  it "replaces a variant's price with a new one and keeps the old one for past sales" do
    product = create_product
    gym, = product["variants"]
    api :patch, "/staff/products/#{product['id']}", body: { variants: [ { id: gym["id"], price: { label: "30 days", amount_minor: 9_000, duration_days: 30 } } ] }
    old = Price.find(data["variants"].first["prices"].first["id"])
    sale = record_sale(chainsaw, member:, price: old, location: bangsar)

    api :patch, "/staff/products/#{product['id']}", body: { variants: [ { id: gym["id"], price: { label: "Monthly", amount_minor: 9_000, duration_days: 30 } } ] }
    expect(data["variants"].first["prices"].map { _1["label"] }).to eq([ "Monthly" ])
    expect(old.reload.archived_at).to be_nil

    api :patch, "/staff/products/#{product['id']}", body: { variants: [ { id: gym["id"], price: { label: "Monthly", amount_minor: 9_900, duration_days: 30 } } ] }

    expect(response).to have_http_status(:ok)
    prices = data["variants"].first["prices"]
    expect(prices.map { _1.slice("amount_minor", "available") }).to contain_exactly(
      { "amount_minor" => 9_000, "available" => false }, { "amount_minor" => 9_900, "available" => true }
    )
    expect(old.reload).to have_attributes(archived_at: be_present, amount_minor: 9_000)
    expect(sale.reload.line_item).to have_attributes(price_id: old.id, unit_amount_minor: 9_000)
  end

  it "keeps a variant off sale when its price changes" do
    product = create_product
    gym, = product["variants"]
    price = add_price(product, gym, label: "Monthly", amount_minor: 9_000)["variants"].first["prices"].first
    api :patch, "/staff/prices/#{price['id']}", body: { available: false }

    api :patch, "/staff/products/#{product['id']}", body: { variants: [ { id: gym["id"], price: { amount_minor: 9_900, duration_days: 30 } } ] }

    expect(response).to have_http_status(:ok)
    expect(data["variants"].first["prices"].map { _1.slice("amount_minor", "available", "archived_at") }).to contain_exactly(
      a_hash_including("amount_minor" => 9_000, "archived_at" => be_present),
      a_hash_including("amount_minor" => 9_900, "available" => false, "archived_at" => nil)
    )
  end

  it "keeps a variant's other prices when the price staff see is sent unchanged" do
    product = create_product
    gym, = product["variants"]
    add_price(product, gym, label: "Monthly", amount_minor: 9_000)
    add_price(product, gym, label: "Premium", amount_minor: 19_000)

    api :patch, "/staff/products/#{product['id']}", body: { variants: [ { id: gym["id"], price: { label: "Monthly", amount_minor: 9_000, duration_days: 30 } } ] }

    expect(response).to have_http_status(:ok)
    expect(data["variants"].first["prices"].map { _1.slice("label", "available") }).to eq([
      { "label" => "Monthly", "available" => true }, { "label" => "Premium", "available" => true }
    ])
  end

  it "swaps two variants' names in one request" do
    product = create_product
    gym, classes = product["variants"]

    api :patch, "/staff/products/#{product['id']}", body: { variants: [
      { id: gym["id"], name: "Gym and classes" }, { id: classes["id"], name: "Gym only" }
    ] }

    expect(response).to have_http_status(:ok)
    expect(data["variants"].to_h { [ _1["id"], _1["name"] ] }).to eq(gym["id"] => "Gym and classes", classes["id"] => "Gym only")
  end

  it "refuses an empty variant list" do
    api :post, "/staff/products", body: body.merge(variants: [])
    expect(response).to have_http_status(:unprocessable_content)
    expect(json.dig("error", "details", "variants")).to include("must include at least one variant")

    api :patch, "/staff/products/#{create_product['id']}", body: { variants: [] }
    expect(response).to have_http_status(:unprocessable_content)
  end

  it "needs a different name for every variant when there are several" do
    api :post, "/staff/products", body: body.merge(variants: [
      { benefits: [ { name: "Gym access" } ] }, { name: "Classes", benefits: [ { name: "Classes" } ] }
    ])
    expect(json.dig("error", "details", "variants")).to include("each need a name when a product has more than one")

    api :post, "/staff/products", body: body.merge(variants: [
      { name: "Gym", benefits: [ { name: "Gym access" } ] }, { name: "gym", benefits: [ { name: "Gym access" } ] }
    ])
    expect(json.dig("error", "details", "variants")).to include("need different names")
  end

  it "changes a variant by id, adds new ones, and keeps the ones left out" do
    product = create_product
    gym, classes = product["variants"]

    api :patch, "/staff/products/#{product['id']}", body: { variants: [
      { id: gym["id"], name: "Gym", benefits: [ { name: "Gym access", usage_limit: 12 } ] },
      { name: "Weekend", benefits: [ { name: "Weekend gym" } ] }
    ] }

    expect(response).to have_http_status(:ok)
    expect(data["variants"].map { _1["name"] }).to eq([ "Gym", "Gym and classes", "Weekend" ])
    expect(data["variants"].first["benefits"].map { _1["usage_limit"] }).to eq([ 12 ])
    expect(data["variants"].second["id"]).to eq(classes["id"])

    api :patch, "/staff/products/#{product['id']}", body: { variants: [ { id: SecureRandom.uuid, name: "Ghost" } ] }
    expect(response).to have_http_status(:not_found)
  end

  it "sells a variant's benefits and keeps its name on the sale and the renewal" do
    product = create_product
    gym, classes = product["variants"]
    add_price(product, gym, label: "Monthly", amount_minor: 9_000)
    price = Price.find(add_price(product, classes, label: "Monthly", amount_minor: 15_000)["prices"].find { _1["variant_id"] == classes["id"] }["id"])

    sale = pay_in_full(record_sale(chainsaw, member:, price:, location: bangsar))
    sale.fulfill!(actor: demo_user)

    line = sale.line_item
    expect(line).to have_attributes(variant_id: classes["id"], variant_name: "Gym and classes")
    expect(line.benefit_terms.map { _1["name"] }).to eq([ "Gym access", "Classes" ])

    api :get, "/staff/sales/#{sale.id}"
    expect(data["line_item"]).to include("variant_name" => "Gym and classes")

    ProductVariant.find(classes["id"]).update!(name: "Renamed")
    api :get, "/staff/members/#{member.id}"
    expect(data["renewal"]).to include("variant_name" => "Gym and classes")

    api :post, "/staff/members/#{member.id}/renewals", key: SecureRandom.uuid, body: { location_id: bangsar.id }
    expect(Sale.find(data["id"]).line_item).to have_attributes(variant_id: classes["id"], variant_name: "Gym and classes")
  end

  it "archives a variant with its prices, but never the last one" do
    product = create_product
    gym, classes = product["variants"]
    add_price(product, gym, label: "Monthly", amount_minor: 9_000)
    add_price(product, classes, label: "Monthly", amount_minor: 15_000)

    api :post, "/staff/variants/#{classes['id']}/archive"

    expect(response).to have_http_status(:ok)
    archived = data["variants"].find { _1["id"] == classes["id"] }
    expect(archived["archived_at"]).to be_present
    expect(archived["prices"].map { _1["available"] }).to eq([ false ])

    api :post, "/staff/products/#{product['id']}/prices",
      body: { variant_id: classes["id"], label: "Again", amount_minor: 1, duration_days: 30 }
    expect(response).to have_http_status(:not_found)

    api :get, "/public/products", token: nil
    expect(data.first["variants"].map { _1["name"] }).to eq([ "Gym only" ])

    api :post, "/staff/variants/#{gym['id']}/archive"
    expect(response).to have_http_status(:unprocessable_content)
    expect(json.dig("error", "code")).to eq("last_variant")
  end

  it "names each line of a purchase with its own variant" do
    api :post, "/staff/products", body: body.merge(name: "Class pack", kind: "pass", variants: [
      { name: "Morning", benefits: [ { name: "Classes", usage_limit: 5 } ] }, { name: "Evening", benefits: [ { name: "Classes", usage_limit: 5 } ] }
    ])
    product = data
    gym, classes = product["variants"]
    lines = [ gym, classes ].map { |variant| { price_id: add_price(product, variant, label: "Monthly", amount_minor: 9_000)["variants"].find { _1["id"] == variant["id"] }["prices"].first["id"], quantity: 1 } }

    api :post, "/staff/sales", key: SecureRandom.uuid, body: { member_id: member.id, location_id: bangsar.id, lines: }

    expect(Sale.find(data["id"]).as_member_api).to include(
      product_name: "Class pack · Morning, Class pack · Evening", variant_name: nil
    )
  end

  it "adds no price to a variant archived while the price was on its way" do
    product = Product.find(create_product["id"])
    stale = product.live_variants.second
    ProductVariant.find(stale.id).archive!

    expect { product.add_price!(label: "Late", amount_minor: 1, duration_days: 30, variant_id: stale.id) }
      .to raise_error(ActiveRecord::RecordNotFound)
    expect(stale.prices.reload).to be_empty
  end

  it "leaves an archived variant's time alone when it is archived again" do
    product = create_product
    stale = ProductVariant.find(product["variants"].second["id"])
    fresh = ProductVariant.find(stale.id)
    fresh.archive!(at: 2.days.ago)

    stale.archive!(at: Time.current)

    expect(fresh.reload.archived_at).to be_within(1.second).of(2.days.ago)
  end

  it "keeps a ticket's one unnamed variant" do
    program = create_program(chainsaw, location: bangsar)
    price, = program.add_ticket!(label: "Drop in", amount_minor: 3_000)

    expect(price.product.variants.map(&:name)).to eq([ nil ])
    expect(price.variant.benefits.map(&:program_ids)).to eq([ [ program.id ] ])
  end

  it "keeps another organization's variants out of reach" do
    foreign = create_offer(ironworks)

    api :post, "/staff/variants/#{foreign.variant_id}/archive"
    expect(response).to have_http_status(:not_found)
    api :post, "/staff/products/#{create_product['id']}/prices",
      body: { variant_id: foreign.variant_id, label: "X", amount_minor: 1, duration_days: 30 }
    expect(response).to have_http_status(:not_found)
  end

  describe "in the database" do
    let(:price) { create_offer(chainsaw) }

    it "never moves a price to another variant" do
      other = price.product.variants.create!(organization: chainsaw, name: "Other")

      expect { ActiveRecord::Base.connection.execute("UPDATE prices SET variant_id = '#{other.id}' WHERE id = '#{price.id}'") }
        .to raise_error(ActiveRecord::StatementInvalid, /immutable/)
    end

    it "refuses a variant from another product" do
      foreign = create_offer(chainsaw)

      expect { foreign.variant.benefits.create!(organization: chainsaw, product: price.product, name: "X") }
        .to raise_error(ActiveRecord::RecordInvalid, /must belong to the product/)
      expect do
        ActiveRecord::Base.connection.execute(<<~SQL)
          UPDATE product_benefits SET variant_id = '#{foreign.variant_id}' WHERE product_id = '#{price.product_id}'
        SQL
      end.to raise_error(ActiveRecord::InvalidForeignKey)
    end

    it "gives a price or benefit written without a variant the product's first variant" do
      product = price.product
      ActiveRecord::Base.connection.execute(<<~SQL)
        INSERT INTO product_benefits (id, organization_id, product_id, kind, name, created_at, updated_at)
        VALUES (gen_random_uuid(), '#{chainsaw.id}', '#{product.id}', 'gym_access', 'Old server', now(), now())
      SQL

      expect(ProductBenefit.find_by(product:, name: "Old server").variant_id).to eq(price.variant_id)
    end
  end
end
