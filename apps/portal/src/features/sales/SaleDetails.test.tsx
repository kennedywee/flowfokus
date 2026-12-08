import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Permission, Schemas } from "@flowfokus/api";
import { state } from "./test-mocks";

const { SaleDetails } = await import("./SaleDetails");

function sale(overrides: Partial<Schemas["Sale"]> = {}): Schemas["Sale"] {
  const line = {
      product_name: "Monthly unlimited",
      price_label: "Monthly",
      quantity: 1,
      unit_amount_minor: 22000,
      total_minor: 22000,
      currency: "MYR",
      terms: { kind: "membership", duration_days: 30, benefits: [] },
    } as unknown as Schemas["SaleLineItem"];
  return {
    id: "sale-1",
    number: "#1058",
    member: { id: "member-1", name: "Hafiz Rahman", email: "hafiz@example.com" },
    location_id: "loc-1",
    channel: "desk",
    occurrence: null,
    booking_id: null,
    booking_ids: [],
    attendees: [],
    currency: "MYR",
    total_minor: 22000,
    paid_minor: 12000,
    balance_minor: 10000,
    payment_status: "partially_paid",
    fulfilled: false,
    renewal: false,
    refunded_minor: 0,
    voided_at: null,
    void_reason: null,
    refunds: [],
    purchased_at: "2026-11-20T10:00:00Z",
    line_item: line,
    line_items: [overrides.line_item ?? line],
    payments: [{ id: "p1", amount_minor: 12000, currency: "MYR", method: "cash", provider: null, reference: null, received_at: "2026-11-20T10:05:00Z", refunded_minor: 0 }],
    fulfillment: null,
    ...overrides,
  } as Schemas["Sale"];
}

const OWNER: Permission[] = ["purchases:fulfill", "purchases:fulfill_unpaid", "payments:create", "purchases:refund", "purchases:void", "memberships:revoke"];
const render = (value: Schemas["Sale"], can: Permission[] = OWNER) => {
  state.allowed = can;
  return renderToStaticMarkup(createElement(SaleDetails, { sale: value })).replaceAll(" ", " ");
};

describe("SaleDetails", () => {
  test("a part paid sale shows both facts, the Unfulfilled group, and what is due in the warning state", () => {
    const html = render(sale());
    expect(html).toContain("Part paid");
    expect(html).toContain("Unfulfilled");
    expect(html).toContain("Monthly unlimited");
    expect(html).toContain("RM 220.00");
    expect(html).toContain('<dl class="sale-sum" data-state="due"><div class="sale-sum__row"><dt>Balance due</dt><dd>RM 100.00</dd>');
    expect(html).toContain('data-record="sale"');
    expect(html).toContain("Hafiz Rahman");
    expect(html).toContain('<span class="tile tile--small" aria-hidden="true">HR</span>');
    expect(html).toContain("Bangsar");
  });

  test("the item's terms line names the price that was sold", () => {
    const html = render(sale());
    expect(html).toContain("Membership · 30 days · Monthly");
    const same = sale({ line_item: { ...sale().line_item, price_label: "30 days" } });
    expect(render(same)).toContain("Membership · 30 days</span>");
  });

  test("a sale with several lines lists each line under its number", () => {
    const first = sale().line_item;
    const pass = {
      ...first,
      id: "line-2",
      product_name: "10 classes",
      price_label: "Pack",
      quantity: 2,
      unit_amount_minor: 15000,
      total_minor: 30000,
      terms: { kind: "pass", duration_days: 60, benefits: [] },
    } as unknown as Schemas["SaleLineItem"];
    const html = render(sale({ line_items: [first, pass], total_minor: 52000 }));
    expect(html).toContain(">#1058</h1>");
    expect(html).toContain("10 classes");
    expect(html).toContain("Pass · 60 days · Pack");
    expect(html).toContain("RM 150.00 × 2");
    expect(html).toContain("RM 520.00");
  });

  test("a renewal shows as the sale's type in Details, not under the title", () => {
    const html = render(sale({ renewal: true }));
    expect(html).toContain(">Type<");
    expect(html).not.toContain("hero__line");
    expect(render(sale())).not.toContain(">Type<");
  });

  test("guest names wrap in the item row", () => {
    const html = render(sale({ attendees: [{ member_id: "m1", name: "Mei Lim", guest: false }, { member_id: null, name: "Arif Hakim", guest: true }] }));
    expect(html).toContain('data-wrap="true">Mei Lim, Arif Hakim (guest)');
  });

  test("Fulfill early and Record payment show with their keys while both are allowed", () => {
    const html = render(sale());
    expect(html).toContain('aria-keyshortcuts="F"');
    expect(html).toContain("Fulfill early");
    expect(html).toContain('aria-keyshortcuts="P"');
    expect(html).toContain("Record payment");
  });

  test("without purchases:fulfill_unpaid the sale cannot be fulfilled early, and says why", () => {
    const html = render(sale(), ["purchases:fulfill", "payments:create"]);
    expect(html).not.toContain("Fulfill early");
    expect(html).not.toContain("Fulfill items");
    expect(html).toContain("Fulfillment opens when the sale is paid in full. RM 100.00 is still due.");
  });

  test("a paid sale offers Fulfill items, and no Record payment", () => {
    const html = render(sale({ payment_status: "paid", paid_minor: 22000, balance_minor: 0 }));
    expect(html).toContain("Fulfill items");
    expect(html).not.toContain("Record payment");
    expect(html).not.toContain('data-state="due"');
  });

  test("a fulfilled sale shows the Fulfilled group with its total, and no Fulfill", () => {
    const html = render(
      sale({
        payment_status: "paid",
        paid_minor: 22000,
        balance_minor: 0,
        fulfilled: true,
        fulfillment: { id: "f1", fulfilled_at: "2026-11-20T10:10:00Z", early: false, unpaid_minor: 0, early_reason: null, revoked_at: null, revoke_reason: null, membership_period: null } as unknown as Schemas["Fulfillment"],
      }),
    );
    expect(html).toContain("Fulfilled");
    expect(html).toContain('<span class="list-group__total">RM 220.00</span>');
    expect(html).not.toContain("access</a>");
    expect(html).not.toContain("Fulfill items");
  });

  test("a voided sale shows the notice with its reason, no actions, and a zero balance", () => {
    const html = render(sale({ payment_status: "void", voided_at: "2026-11-20T11:00:00Z", void_reason: "Entered twice", payments: [], paid_minor: 0 }));
    expect(html).toContain("This sale was voided");
    expect(html).toContain("Entered twice");
    expect(html).toContain('data-state="void"');
    expect(html).not.toContain("Record payment");
    expect(html).not.toContain("Fulfill");
  });

  test("a refund shows as a negative row, and the refunded part of its payment", () => {
    const html = render(
      sale({
        payment_status: "paid",
        paid_minor: 22000,
        balance_minor: 0,
        refunded_minor: 1000,
        payments: [{ id: "p1", amount_minor: 22000, currency: "MYR", method: "cash", provider: null, reference: null, received_at: "2026-11-20T10:05:00Z", refunded_minor: 1000 }],
        refunds: [{ id: "r1", payment_id: "p1", amount_minor: 1000, currency: "MYR", reason: "Goodwill", refunded_at: "2026-11-20T12:00:00Z" } as unknown as Schemas["Refund"]],
      }),
    );
    expect(html).toContain("Refund · Cash");
    expect(html).toContain("−RM 10.00");
    expect(html).toContain("RM 10.00 refunded");
  });

  test("activity lists only what Rails recorded, without a comment box", () => {
    const html = render(sale());
    expect(html).toContain("Sold · RM 220.00");
    expect(html).toContain("Paid RM 120.00 by cash");
    expect(html).not.toContain("Leave a comment");
  });
});
