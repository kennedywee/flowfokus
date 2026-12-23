import { describe, expect, test } from "bun:test";
import type { Schemas } from "@flowfokus/api";
import {
  activeFilters,
  addVariant,
  changedVariants,
  checkDraft,
  checkPrice,
  draftChanged,
  filterFromSearch,
  filterProducts,
  mainPrice,
  priceLabel,
  priceSpec,
  productCounts,
  productFields,
  readProductsSearch,
  saleState,
  searchFromFilters,
  showsVariants,
  sortProducts,
  startBenefits,
  startDraft,
  termsText,
} from "./facts";

type Price = Schemas["Price"];

function price(id: string, amount: number, extra: Partial<Price> = {}): Price {
  return { id, variant_id: "v1", label: "30 days", amount_minor: amount, currency: "MYR", duration_days: 30, available: true, archived_at: null, ...extra };
}

const gym: Schemas["Benefit"] = { id: "b1", kind: "gym_access", name: "Gym access", usage_limit: null, location_id: null, program_ids: [], program_kind: null };

function product(overrides: Partial<Schemas["StaffProduct"]> = {}): Schemas["StaffProduct"] {
  const benefits = overrides.benefits ?? [gym];
  const prices = overrides.prices ?? [price("a", 22000)];
  return {
    id: "p1",
    kind: "membership",
    program_id: null,
    name: "Monthly unlimited",
    description: null,
    published: true,
    benefits,
    prices,
    variants: [{ id: "v1", name: null, archived_at: null, benefits, prices }],
    ...overrides,
  };
}

const archived = { available: false, archived_at: "2026-10-01T00:00:00Z" };

describe("the main price", () => {
  test("is the first price on sale", () => {
    const item = product({ prices: [price("old", 20000, archived), price("a", 22000), price("b", 60000)] });
    expect(mainPrice(item)?.id).toBe("a");
  });

  test("falls back to a price off sale, then an archived one", () => {
    expect(mainPrice(product({ prices: [price("old", 20000, archived), price("off", 22000, { available: false })] }))?.id).toBe("off");
    expect(mainPrice(product({ prices: [price("old", 20000, archived)] }))?.id).toBe("old");
    expect(mainPrice(product({ prices: [] }))).toBeNull();
  });
});

describe("sale state", () => {
  test("follows published and prices on sale", () => {
    expect(saleState(product())).toBe("on_sale");
    expect(saleState(product({ published: false }))).toBe("staff_only");
    expect(saleState(product({ prices: [price("a", 22000, { available: false })] }))).toBe("not_sold");
    expect(saleState(product({ prices: [] }))).toBe("not_sold");
  });
});

describe("terms", () => {
  test("say the length, and a pass's uses first", () => {
    expect(termsText(product())).toBe("30 days");
    const pass = product({
      kind: "pass",
      benefits: [{ id: "b", kind: "program_access", name: "Classes", usage_limit: 10, location_id: null, program_ids: [], program_kind: null }],
      prices: [price("a", 28000, { duration_days: 60 })],
    });
    expect(termsText(pass)).toBe("10 bookings · 60 days");
  });
});

describe("the list", () => {
  const list = [
    product({ id: "1", name: "Zumba", published: false }),
    product({ id: "2", name: "annual", prices: [] }),
    product({ id: "3", name: "Day pass", kind: "pass" }),
    product({ id: "4", name: "Drop-in", kind: "ticket" }),
  ];

  const none = { type: [], typeNot: false, status: [], statusNot: false };

  test("leaves out tickets, and the default sort puts products not sold last", () => {
    const all = filterProducts(list, none, "");
    expect(all.map((p) => p.id).sort()).toEqual(["1", "2", "3"]);
    expect(sortProducts(all, { column: "status", direction: "asc" }).map((p) => p.id)).toEqual(["3", "1", "2"]);
    expect(sortProducts(all, { column: "name", direction: "desc" }).map((p) => p.id)).toEqual(["1", "3", "2"]);
  });

  test("filters by type, status, and name", () => {
    expect(filterProducts(list, { ...none, type: ["pass"] }, "").map((p) => p.id)).toEqual(["3"]);
    expect(filterProducts(list, { ...none, status: ["staff_only", "not_sold"] }, "").map((p) => p.id).sort()).toEqual(["1", "2"]);
    expect(filterProducts(list, none, "ANN").map((p) => p.id)).toEqual(["2"]);
  });

  test("a flipped chip leaves out the values", () => {
    expect(filterProducts(list, { ...none, type: ["pass"], typeNot: true }, "").map((p) => p.id).sort()).toEqual(["1", "2"]);
    expect(filterProducts(list, { ...none, status: ["not_sold"], statusNot: true }, "").map((p) => p.id).sort()).toEqual(["1", "3"]);
  });

  test("counts each value", () => {
    expect(productCounts(list)).toEqual({ membership: 2, pass: 1, on_sale: 1, staff_only: 1, not_sold: 1 });
  });

  test("reads the URL and ignores unknown values", () => {
    expect(readProductsSearch({ type: " pass ", status: 3, q: "" })).toEqual({ type: "pass" });
    expect(filterFromSearch({ type: "pass,ticket", status: "not_sold" })).toEqual({ type: ["pass"], typeNot: false, status: ["not_sold"], statusNot: false });
  });

  test("keeps a flipped chip in the URL", () => {
    const search = readProductsSearch({ type: "pass", type_not: true, status_not: true });
    expect(search).toEqual({ type: "pass", type_not: true });
    const chips = activeFilters(filterFromSearch(search));
    expect(chips).toEqual([{ field: "type", values: ["pass"], negated: true }]);
    expect(searchFromFilters(chips)).toEqual({ type: "pass", type_not: true });
  });
});

describe("the form", () => {
  test("starts from the product's fields, live variants, and each variant's current price", () => {
    const item = product({
      variants: [
        { id: "v1", name: "Gym", archived_at: null, benefits: [gym], prices: [price("old", 10000, archived), price("now", 12050, { label: "Monthly" })] },
        { id: "v0", name: "Old", archived_at: "2026-10-01T00:00:00Z", benefits: [gym], prices: [] },
      ],
    });
    const draft = startDraft(item);
    expect(draft).toMatchObject({ name: "Monthly unlimited", published: true });
    expect(draft.variants).toHaveLength(1);
    expect(draft.variants[0]).toMatchObject({ id: "v1", name: "Gym", amount: "120.50", days: "30", current: { label: "Monthly", days: "30" } });
    expect(draftChanged(draft, startDraft(item))).toBe(false);
    expect(draftChanged({ ...draft, name: "Other" }, draft)).toBe(true);
  });

  test("numbers rows from the draft, so the server and the browser render the same ids", () => {
    const draft = startDraft(undefined);
    const variant = draft.variants[0]!;
    expect(startDraft(undefined)).toEqual(draft);
    expect([variant.key, ...variant.benefits.map((item) => item.key)]).toEqual([1, 2]);
    expect(draft.nextKey).toBe(3);
  });

  test("checks name, price, length, and benefits", () => {
    const draft = { ...startDraft(undefined), name: " " };
    const variant = draft.variants[0]!;
    variant.amount = "12.345";
    variant.days = "0";
    variant.benefits[0]!.name = "";
    variant.benefits[0]!.usage = "-1";
    const errors = checkDraft(draft, "MYR");
    expect(errors.name).toBeDefined();
    expect(errors.price?.[variant.key]).toEqual({ amount: "Enter a price, like 120.50.", days: "Enter 1 to 3660 days." });
    expect(errors.benefit?.[variant.benefits[0]!.key]).toMatchObject({ name: "Enter a name.", usage: expect.any(String) });
    expect(checkDraft({ ...draft, variants: [{ ...variant, benefits: [] }] }, "MYR").benefits).toBe("Add at least one benefit.");
  });

  test("asks for programs when a benefit books selected programs", () => {
    const draft = { ...startDraft(undefined), name: "Pass" };
    const variant = draft.variants[0]!;
    variant.benefits = startBenefits("pass", 9);
    variant.amount = "10";
    variant.benefits[0]!.scope = "selected";
    expect(checkDraft(draft, "MYR").benefit?.[9]?.programs).toBe("Pick at least one program.");
  });

  test("sends each variant with its price in the API's shape", () => {
    const draft = { ...startDraft(undefined), name: " Pass " };
    draft.variants[0]!.benefits = startBenefits("pass", 9);
    draft.variants[0]!.amount = "280";
    draft.variants[0]!.days = "60";
    expect(productFields(draft, "MYR")).toEqual({
      name: "Pass",
      description: null,
      published: false,
      variants: [
        {
          name: null,
          benefits: [{ kind: "program_access", name: "Group classes", usage_limit: 10, location_id: null, program_ids: [], program_kind: "group_class" }],
          price: { label: "60 days", amount_minor: 28000, duration_days: 60 },
        },
      ],
    });
  });
});

describe("variants", () => {
  test("the list counts live variants", () => {
    const variant = (id: string, archived_at: string | null = null) => ({ id, name: id, archived_at, benefits: [gym], prices: [price(id, 22000)] });
    expect(termsText(product({ variants: [variant("a"), variant("b"), variant("c", "2026-10-01T00:00:00Z")] }))).toBe("2 variants · 30 days");
    expect(termsText(product())).toBe("30 days");
  });

  test("a variant with no price can be edited without adding one", () => {
    const start = startDraft(product({ prices: [price("a", 22000, { archived_at: "2026-10-01T00:00:00Z", available: false })] }));
    expect(checkDraft(start, "MYR")).toEqual({});
    expect(changedVariants({ ...start, description: "New" }, start, "MYR")).toEqual([]);

    const added = { ...start, variants: start.variants.map((variant) => ({ ...variant, amount: "12.345" })) };
    expect(checkDraft(added, "MYR").price).toBeDefined();
  });

  test("a new variant copies the last one's benefits and length, and asks for names", () => {
    const start = { ...startDraft(undefined), name: "Unlimited" };
    start.variants[0]!.amount = "120";
    start.variants[0]!.days = "90";
    expect(showsVariants(start)).toBe(false);

    const draft = addVariant(start);
    const [first, second] = draft.variants;
    expect(showsVariants(draft)).toBe(true);
    expect(second).toMatchObject({ amount: "", days: "90" });
    expect(second!.benefits.map((item) => item.name)).toEqual(first!.benefits.map((item) => item.name));
    expect(new Set(draft.variants.flatMap((variant) => [variant.key, ...variant.benefits.map((item) => item.key)])).size).toBe(draft.nextKey - 1);

    second!.amount = "150";
    expect(checkDraft(draft, "MYR").variant).toEqual({ [first!.key]: { name: "Enter a name." }, [second!.key]: { name: "Enter a name." } });
    first!.name = "Gym";
    second!.name = " gym ";
    expect(checkDraft(draft, "MYR").variant).toEqual({ [second!.key]: { name: "Use a different name." } });
    second!.name = "Gym and classes";
    expect(checkDraft(draft, "MYR")).toEqual({});
  });

  test("an edit sends only new and changed variants, and keeps the price label while the length stays", () => {
    const item = product({
      variants: [
        { id: "v1", name: "Gym", archived_at: null, benefits: [gym], prices: [price("a", 12000, { label: "Standard" })] },
        { id: "v2", name: "Classes", archived_at: null, benefits: [gym], prices: [price("b", 18000)] },
      ],
    });
    const start = startDraft(item);
    expect(changedVariants(start, start, "MYR")).toEqual([]);

    const draft = addVariant({
      ...start,
      variants: start.variants.map((variant) => (variant.id === "v1" ? { ...variant, amount: "130" } : variant.id === "v2" ? { ...variant, days: "90" } : variant)),
    });
    draft.variants[2]!.name = "Weekend";
    draft.variants[2]!.amount = "60";
    expect(changedVariants(draft, start, "MYR").map((variant) => [variant.id, variant.name, variant.price])).toEqual([
      ["v1", "Gym", { label: "Standard", amount_minor: 13000, duration_days: 30 }],
      ["v2", "Classes", { label: "90 days", amount_minor: 18000, duration_days: 90 }],
      [undefined, "Weekend", { label: "90 days", amount_minor: 6000, duration_days: 90 }],
    ]);

    const renamed = { ...start, variants: start.variants.map((variant) => (variant.id === "v1" ? { ...variant, name: "Gym floor" } : variant)) };
    expect(changedVariants(renamed, start, "MYR").map((variant) => [variant.id, variant.name, "price" in variant])).toEqual([["v1", "Gym floor", false]]);
  });
});

describe("prices", () => {
  test("a new price is the amount and the length staff typed", () => {
    expect(priceSpec("240", "30", "MYR")).toEqual({ label: "30 days", amount_minor: 24000, duration_days: 30 });
    expect(priceSpec("12.345", "30", "MYR")).toBeNull();
    expect(priceLabel(7)).toBe("7 days (1 week)");
  });

  test("checks the amount and the length", () => {
    expect(checkPrice("12.345", "0", "MYR")).toEqual({ amount: "Enter a price, like 120.50.", days: "Enter 1 to 3660 days." });
    expect(checkPrice("120", "30", "MYR")).toEqual({});
  });
});
