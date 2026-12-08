require "rails_helper"

RSpec.describe "Sales with several lines" do
  let(:location) { create_location(chainsaw) }
  let(:member) { create_member(chainsaw) }
  let(:membership) { create_offer(chainsaw, name: "Monthly", amount_minor: 12_000) }
  let(:pass) { create_pass(chainsaw, name: "10 classes", usage_limit: 10, amount_minor: 20_000) }
  let(:lines) { [ { price_id: membership.id }, { price_id: pass.id, quantity: 2 } ] }
  let(:body) { { member_id: member.id, location_id: location.id, lines: } }

  before { chainsaw && demo_user }

  def line_errors = json.dig("error", "details", "lines")

  it "records every line in order and totals them" do
    api :post, "/staff/sales", key: SecureRandom.uuid, body: body

    expect(response).to have_http_status(:created)
    expect(data["total_minor"]).to eq(52_000)
    expect(data["line_items"].map { _1.slice("product_name", "quantity", "total_minor") }).to eq([
      { "product_name" => "Monthly", "quantity" => 1, "total_minor" => 12_000 },
      { "product_name" => "10 classes", "quantity" => 2, "total_minor" => 40_000 }
    ])
    expect(data["line_item"]["product_name"]).to eq("Monthly")
    expect(data["line_items"].pluck("fulfillment")).to eq([ nil, nil ])
  end

  it "replays the same lines and rejects different lines on the same key" do
    key = SecureRandom.uuid
    api :post, "/staff/sales", key:, body: body
    first_id = data["id"]

    expect { api :post, "/staff/sales", key:, body: body }.not_to change(Sale, :count)
    expect(data["id"]).to eq(first_id)

    api :post, "/staff/sales", key:, body: body.merge(lines: [ { price_id: pass.id, quantity: 3 } ])
    expect(response).to have_http_status(:conflict)
  end

  it "delivers every line together and multiplies a pass's uses" do
    api :post, "/staff/sales", key: SecureRandom.uuid, body: body
    sale = pay_in_full(Sale.find(data["id"]))

    api :post, "/staff/sales/#{sale.id}/fulfill"

    expect(data["fulfilled"]).to be(true)
    expect(data["line_items"].map { _1["fulfillment"].present? }).to eq([ true, true ])
    expect(member.entitlements.where(kind: "program_access").sole.usage_limit).to eq(20)
    expect(member.membership.periods.count).to eq(1)
  end

  it "delivers only the chosen lines, then the rest" do
    api :post, "/staff/sales", key: SecureRandom.uuid, body: body
    sale = pay_in_full(Sale.find(data["id"]))
    membership_line, pass_line = sale.line_items.map(&:id)

    api :post, "/staff/sales/#{sale.id}/fulfill", body: { line_item_ids: [ pass_line ] }

    expect(response).to have_http_status(:created)
    expect(data["fulfilled"]).to be(false)
    expect(data["line_items"].map { _1["fulfillment"].present? }).to eq([ false, true ])
    expect(member.reload.membership).to be_nil

    api :post, "/staff/sales/#{sale.id}/fulfill", body: { line_item_ids: [ membership_line ] }

    expect(response).to have_http_status(:created)
    expect(data["fulfilled"]).to be(true)
    expect(member.reload.membership.periods.count).to eq(1)
  end

  it "refuses an empty choice and an item from another sale" do
    api :post, "/staff/sales", key: SecureRandom.uuid, body: body
    sale = pay_in_full(Sale.find(data["id"]))
    other = record_sale(chainsaw, member:, price: membership, location:)

    expect { api :post, "/staff/sales/#{sale.id}/fulfill", body: { line_item_ids: [] } }.not_to change(Fulfillment, :count)
    expect(response).to have_http_status(:bad_request)

    expect {
      api :post, "/staff/sales/#{sale.id}/fulfill", body: { line_item_ids: [ other.line_items.first.id ] }
    }.not_to change(Fulfillment, :count)
    expect(response).to have_http_status(:not_found)
  end

  it "revokes every line together" do
    api :post, "/staff/sales", key: SecureRandom.uuid, body: body
    sale = pay_in_full(Sale.find(data["id"]))
    sale.fulfill!(actor: demo_user)

    api :post, "/staff/sales/#{sale.id}/revoke", body: { reason: "Banned" }

    expect(response).to have_http_status(:ok)
    expect(data["line_items"].map { _1.dig("fulfillment", "revoked_at") }).to all(be_present)
    expect(member.entitlements.valid_at(Time.current)).to be_empty
  end

  it "rejects a second membership, a repeated price, and a membership quantity" do
    other = create_offer(chainsaw, name: "Yearly")
    [
      [ [ { price_id: membership.id }, { price_id: other.id } ], "can hold one membership" ],
      [ [ { price_id: pass.id }, { price_id: pass.id } ], "list each price once. Change its quantity instead." ],
      [ [ { price_id: membership.id, quantity: 2 } ], "Monthly: quantity must be 1 for a membership" ]
    ].each do |given, message|
      expect { api :post, "/staff/sales", key: SecureRandom.uuid, body: body.merge(lines: given) }.not_to change(Sale, :count)
      expect(response).to have_http_status(:unprocessable_content)
      expect(line_errors).to include(message)
    end
  end

  it "keeps a pass without a use limit at quantity 1" do
    unlimited = create_pass(chainsaw, name: "Open week", usage_limit: nil)

    api :post, "/staff/sales", key: SecureRandom.uuid, body: body.merge(lines: [ { price_id: unlimited.id, quantity: 2 } ])

    expect(response).to have_http_status(:unprocessable_content)
    expect(line_errors).to include("Open week: quantity must be 1 for a pass without a use limit")
  end

  it "sells a ticket only on its own" do
    program = create_program(chainsaw, location:)
    ticket = chainsaw.products.create!(name: "Drop-in", kind: "ticket", program:, published: true)
    ticket.default_variant.benefits.create!(organization: chainsaw, product: ticket, kind: "program_access", name: "Class", usage_limit: 1, program_ids: [ program.id ])
    ticket_price = ticket.default_variant.prices.create!(organization: chainsaw, product: ticket, label: "Standard", amount_minor: 3_000, currency: "MYR")

    api :post, "/staff/sales", key: SecureRandom.uuid, body: body.merge(lines: [ { price_id: ticket_price.id }, { price_id: pass.id } ])

    expect(response).to have_http_status(:unprocessable_content)
    expect(line_errors).to include("can hold a ticket only on its own")
  end

  it "reports an empty list and an unknown price" do
    api :post, "/staff/sales", key: SecureRandom.uuid, body: body.merge(lines: [])
    expect(line_errors).to eq([ "must include a product" ])

    api :post, "/staff/sales", key: SecureRandom.uuid, body: body.merge(lines: [ { price_id: SecureRandom.uuid } ])
    expect(line_errors).to eq([ "include a price that was not found" ])
  end

  it "names every product on the member's own sale list" do
    api :post, "/staff/sales", key: SecureRandom.uuid, body: body

    expect(member.as_account_api[:sales].sole[:product_name]).to eq("Monthly, 10 classes")
  end
end
