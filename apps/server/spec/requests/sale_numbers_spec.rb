require "rails_helper"

RSpec.describe "Sale numbers" do
  let(:location) { create_location(chainsaw) }
  let(:member) { create_member(chainsaw) }
  let(:price) { create_offer(chainsaw, name: "Monthly") }

  before { chainsaw && demo_user }

  def sell = record_sale(chainsaw, member:, price:, location:)

  it "numbers each organization's sales in order, starting at #1001" do
    first = sell
    second = sell
    other = record_sale(ironworks, member: create_member(ironworks), price: create_offer(ironworks), location: create_location(ironworks))

    expect([ first.number, second.number, other.number ]).to eq(%w[#1001 #1002 #1001])

    api :get, "/staff/sales/#{second.id}"
    expect(data["number"]).to eq("#1002")
    expect(member.as_account_api[:sales].first[:number]).to eq("#1002")
  end

  it "numbers renewals and online sales from the same counter" do
    sell.then { pay_in_full(_1).fulfill!(actor: demo_user) }

    api :post, "/staff/members/#{member.id}/renewals", key: SecureRandom.uuid, body: { location_id: location.id }

    expect(data["number"]).to eq("#1002")
  end

  it "refuses a next number below one a sale took while the form was open" do
    chainsaw.update_columns(next_sale_number: 1005)
    stale = Organization.find(chainsaw.id)
    chainsaw.take_sale_number!

    expect { stale.update_settings!(next_sale_number: 1005) }.to raise_error(ActiveRecord::RecordInvalid, /can only go up/)
    expect(chainsaw.reload.next_sale_number).to eq(1006)
  end

  it "skips a number that an old prefix or suffix already printed" do
    chainsaw.update!(sale_number_suffix: "0")
    expect(sell.number).to eq("#10010")

    chainsaw.update!(sale_number_suffix: "", next_sale_number: 10_010)

    expect(sell.number).to eq("#10011")
    expect(chainsaw.reload.next_sale_number).to eq(10_012)
  end

  it "refuses a sale cleanly once the last number is taken" do
    chainsaw.update!(next_sale_number: Organization::MAX_SALE_NUMBER)

    expect(sell.number).to eq("#999999999")
    expect { sell }.to raise_error(ActiveRecord::RecordInvalid, /has run out/)
  end

  it "applies a new prefix and suffix to new sales only" do
    old = sell

    api :patch, "/staff/organization", body: { sale_number_prefix: " INV- ", sale_number_suffix: "-KL", next_sale_number: 5000 }

    expect(response).to have_http_status(:ok)
    expect(data).to include("sale_number_prefix" => "INV-", "sale_number_suffix" => "-KL", "next_sale_number" => 5000)
    expect(sell.number).to eq("INV-5000-KL")
    expect(old.reload.number).to eq("#1001")
  end

  it "never lowers the next number" do
    sell
    sell

    api :patch, "/staff/organization", body: { next_sale_number: 1002 }

    expect(response).to have_http_status(:unprocessable_content)
    expect(json.dig("error", "details", "next_sale_number")).to eq([ "can only go up. Sales up to 1002 already have numbers." ])
    expect(chainsaw.reload.next_sale_number).to eq(1003)
  end

  it "rejects a prefix with spaces or more than 12 characters" do
    api :patch, "/staff/organization", body: { sale_number_prefix: "INV 2026", sale_number_suffix: "A" * 13 }

    expect(response).to have_http_status(:unprocessable_content)
    expect(json.dig("error", "details").keys).to match_array(%w[sale_number_prefix sale_number_suffix])
  end

  it "keeps a sale's number fixed" do
    sale = sell

    expect { sale.update!(number: "#9999") }.to raise_error(ActiveRecord::ReadonlyAttributeError)
    expect(sale.reload.number).to eq("#1001")
  end

  it "does not use a number for a sale that fails" do
    api :post, "/staff/sales", key: SecureRandom.uuid, body: { member_id: member.id, location_id: location.id, lines: [] }
    expect(response).to have_http_status(:unprocessable_content)

    expect(sell.number).to eq("#1001")
  end
end
