import { describe, expect, test } from "bun:test";
import { formatMoney, type Schemas } from "@flowfokus/api";
import {
  checkNewSale,
  clampQuantity,
  createdText,
  draftBalance,
  paymentsWithin,
  draftTotal,
  filterOptions,
  optionFacts,
  optionTitle,
  saleOptions,
  stackable,
  unaddableReason,
  type SaleOption,
} from "./saleDraft";

function price(overrides: Partial<Schemas["Price"]> = {}): Schemas["Price"] {
  return {
    id: "price-1",
    variant_id: "variant-1",
    label: "Monthly",
    amount_minor: 22000,
    currency: "MYR",
    duration_days: 30,
    available: true,
    archived_at: null,
    ...overrides,
  };
}

function product(overrides: Partial<Schemas["StaffProduct"]> = {}): Schemas["StaffProduct"] {
  return {
    kind: "membership",
    program_id: null,
    id: "product-1",
    name: "Monthly unlimited",
    description: null,
    published: true,
    benefits: [],
    prices: [price()],
    ...overrides,
    variants: overrides.variants ?? [
      { id: "variant-1", name: null, archived_at: null, benefits: overrides.benefits ?? [], prices: overrides.prices ?? [price()] },
    ],
  };
}

const pass = product({
  id: "product-2",
  kind: "pass",
  name: "10-class pass",
  benefits: [
    { id: "b-1", kind: "program_access", name: "Classes", usage_limit: 10, location_id: null, program_ids: [], program_kind: null },
  ],
  prices: [price({ id: "price-2", label: "Pack", amount_minor: 28000, duration_days: 60 })],
});

describe("saleOptions", () => {
  test("lists available prices and leaves out tickets and unavailable prices", () => {
    const options = saleOptions([
      product({ prices: [price(), price({ id: "old", available: false })] }),
      pass,
      product({ id: "ticket", kind: "ticket", prices: [price({ id: "t", duration_days: null })] }),
    ]);
    expect(options.map((option) => option.price.id)).toEqual(["price-1", "price-2"]);
    expect(options.map((option) => option.kind)).toEqual(["membership", "pass"]);
  });
});

describe("option text", () => {
  test("adds the price label only when a product has several prices", () => {
    const two = saleOptions([product({ prices: [price(), price({ id: "year", label: "Yearly", duration_days: 365 })] })]);
    expect(optionTitle(two[1]!, two)).toBe("Monthly unlimited · Yearly");
    const one = saleOptions([product()]);
    expect(optionTitle(one[0]!, one)).toBe("Monthly unlimited");
  });

  test("names the variant, and the price only when the variant has several", () => {
    const classes = { id: "variant-2", name: "Classes", archived_at: null, prices: [], benefits: pass.benefits };
    const options = saleOptions([
      product({
        kind: "pass",
        variants: [
          { id: "variant-1", name: "Gym", archived_at: null, prices: [price()], benefits: [] },
          { ...classes, prices: [price({ id: "c1", variant_id: "variant-2" }), price({ id: "c2", variant_id: "variant-2", label: "Yearly" })] },
        ],
      }),
    ]);
    expect(options.map((option) => optionTitle(option, options))).toEqual([
      "Monthly unlimited · Gym",
      "Monthly unlimited · Classes · Monthly",
      "Monthly unlimited · Classes · Yearly",
    ]);
    expect(options.map(stackable)).toEqual([false, true, true]);
  });

  test("shows limited use, the term, and staff only", () => {
    const [option] = saleOptions([{ ...pass, published: false }]);
    expect(optionFacts(option!)).toBe("10 bookings · 60 days · Staff only");
    expect(optionFacts(saleOptions([product()])[0]!)).toBe("30 days");
  });
});

describe("filterOptions", () => {
  const options = saleOptions([product(), pass]);
  test("matches the name or label and the kind", () => {
    expect(filterOptions(options, "class", "all").map((option) => option.price.id)).toEqual(["price-2"]);
    expect(filterOptions(options, "MONTHLY", "all").map((option) => option.price.id)).toEqual(["price-1"]);
    expect(filterOptions(options, "", "pass").map((option) => option.price.id)).toEqual(["price-2"]);
    expect(filterOptions(options, "", "all")).toHaveLength(2);
  });
});

describe("checkNewSale", () => {
  test("names each missing choice", () => {
    expect(checkNewSale({ memberId: "", lineCount: 0, locationId: "" })).toEqual({
      member: "Choose a member to create the sale.",
      product: "Add a product to create the sale.",
      location: "Choose where the sale happens.",
    });
    expect(checkNewSale({ memberId: "m", lineCount: 2, locationId: "l" })).toEqual({
      member: undefined,
      product: undefined,
      location: undefined,
    });
  });
});

const cash = (amount_minor: number, key = `k-${amount_minor}`) => ({ key, method: "cash" as const, amount_minor, reference: "" });

describe("draftBalance", () => {
  test("subtracts the draft payment", () => {
    expect(draftBalance(53000, [])).toBe(53000);
    expect(draftBalance(53000, [cash(30000)])).toBe(23000);
    expect(draftBalance(53000, [cash(30000), cash(23000)])).toBe(0);
  });

  test("keeps the payments that still fit a smaller total, oldest first", () => {
    const payments = [cash(10000), cash(20000), cash(5000)];
    expect(paymentsWithin(payments, 35000)).toEqual(payments);
    expect(paymentsWithin(payments, 30000)).toEqual(payments.slice(0, 2));
    expect(paymentsWithin(payments, 5000)).toEqual([]);
  });
});

const membership: SaleOption = { product: product(), price: price(), kind: "membership", variantName: null, benefits: [] };
const passOption: SaleOption = { product: pass, price: price({ id: "price-2", amount_minor: 28000 }), kind: "pass", variantName: null, benefits: pass.benefits };

describe("lines", () => {
  const other: SaleOption = { ...membership, price: price({ id: "price-3" }) };

  test("lets only a pass with limited uses take a quantity", () => {
    expect(stackable(passOption)).toBe(true);
    expect(stackable(membership)).toBe(false);
    expect(stackable({ ...passOption, benefits: [] })).toBe(false);
  });

  test("blocks a price already added and a second membership", () => {
    const lines = [{ option: membership, quantity: 1 }];
    expect(unaddableReason(membership, lines)).toBe("Added");
    expect(unaddableReason(other, lines)).toBe("One membership per sale");
    expect(unaddableReason(passOption, lines)).toBeUndefined();
  });

  test("blocks a product once the sale holds 20", () => {
    const full = Array.from({ length: 20 }, (_, index) => ({ option: { ...passOption, price: { ...passOption.price, id: `p-${index}` } }, quantity: 1 }));
    expect(unaddableReason(passOption, full)).toBe("20 products per sale");
  });

  test("reads a typed quantity and keeps it from 1 to 10", () => {
    expect(clampQuantity("3")).toBe(3);
    expect(clampQuantity("0")).toBe(1);
    expect(clampQuantity("25")).toBe(10);
    expect(clampQuantity("")).toBeNull();
  });

  test("totals each price times its quantity", () => {
    expect(draftTotal([])).toBe(0);
    expect(draftTotal([{ option: membership, quantity: 1 }, { option: passOption, quantity: 2 }])).toBe(22000 + 2 * 28000);
  });
});

describe("createdText", () => {
  test("says what is due, or paid in full", () => {
    expect(createdText({ productName: "Monthly unlimited", memberName: "Mei", balance_minor: 0, currency: "MYR" })).toBe(
      "Monthly unlimited for Mei. Paid in full.",
    );
    expect(createdText({ productName: "Monthly unlimited", memberName: "Mei", balance_minor: 2000, currency: "MYR" })).toBe(
      `Monthly unlimited for Mei. ${formatMoney(2000, "MYR")} is due.`,
    );
  });
});
