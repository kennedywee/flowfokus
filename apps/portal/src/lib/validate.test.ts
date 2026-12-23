import { describe, expect, test } from "bun:test";
import { createProductInput, createSaleInput, updatePriceInput, updateProductInput, deskLocationInput, entryInput, formInput, formRecordInput, isSlug, recordFieldsInput, recordPaymentInput, screenFieldsInput, slugInput, themeInput } from "./validate";
import { parseAmountToMinor } from "./format";

const id = "0b7c1d2e-3f40-4a5b-8c6d-7e8f9a0b1c2d";

describe("slugs", () => {
  test.each([
    ["chainsaw", true],
    ["iron-works", true],
    ["Chainsaw", false],
    ["-chainsaw", false],
    ["chain.saw", false],
    ["../staff", false],
    ["", false],
  ])("%s → %p", (value, expected) => expect(isSlug(value)).toBe(expected));

  test("rejects a slug that tries to reach another path", () => {
    expect(() => slugInput({ slug: "chainsaw/../../public" })).toThrow();
  });
});

describe("write inputs", () => {
  test("sale input keeps only contract fields", () => {
    const input = createSaleInput({
      slug: "chainsaw",
      idempotencyKey: id,
      member_id: id,
      price_id: id,
      location_id: id,
      Authorization: "Bearer stolen",
      "Flowfokus-Organization": "ironworks",
    } as never);
    expect(Object.keys(input).sort()).toEqual(["idempotencyKey", "location_id", "member_id", "price_id", "slug"]);
  });

  test("sale lines keep a UUID and a quantity from 1 to 10", () => {
    const base = { slug: "chainsaw", idempotencyKey: id, member_id: id, location_id: id };
    const input = createSaleInput({ ...base, lines: [{ price_id: id, quantity: 2, extra: "x" }, { price_id: id }] } as never);
    expect(input.lines).toEqual([
      { price_id: id, quantity: 2 },
      { price_id: id, quantity: 1 },
    ]);
    expect(input.price_id).toBeUndefined();
    expect(() => createSaleInput({ ...base, lines: [] })).toThrow();
    expect(() => createSaleInput({ ...base, lines: [{ price_id: id, quantity: 11 }] })).toThrow();
  });

  test("desk location input keeps only the slug and a UUID", () => {
    const input = deskLocationInput({ slug: "chainsaw", location_id: id.toUpperCase(), extra: "x" } as never);
    expect(input).toEqual({ slug: "chainsaw", location_id: id });
    expect(() => deskLocationInput({ slug: "chainsaw", location_id: "front-desk" })).toThrow();
  });

  test("desk location input accepts All locations only in lowercase", () => {
    expect(deskLocationInput({ slug: "chainsaw", location_id: "all" })).toEqual({ slug: "chainsaw", location_id: "all" });
    expect(() => deskLocationInput({ slug: "chainsaw", location_id: "ALL" })).toThrow();
    expect(() => deskLocationInput({ slug: "chainsaw", location_id: "front-desk" })).toThrow();
  });

  test("theme input accepts only system, light, or dark", () => {
    expect(themeInput({ theme: "light", extra: "x" } as never)).toEqual({ theme: "light" });
    expect(() => themeInput({ theme: "sepia" })).toThrow();
    expect(() => themeInput({ theme: "Dark" })).toThrow();
  });

  test("ids must be UUIDs", () => {
    expect(() => createSaleInput({ slug: "chainsaw", idempotencyKey: id, member_id: "1", price_id: id, location_id: id })).toThrow();
  });

  test("payment method and amount are checked", () => {
    const base = { slug: "chainsaw", idempotencyKey: id, saleId: id, amount_minor: 5000, method: "cash" as const };
    expect(recordPaymentInput(base).reference).toBeNull();
    expect(() => recordPaymentInput({ ...base, method: "card" as never })).toThrow();
    expect(() => recordPaymentInput({ ...base, amount_minor: 1.5 })).toThrow();
  });
});

describe("parseAmountToMinor", () => {
  test.each([
    ["120", 12000],
    ["120.5", 12050],
    ["120.05", 12005],
    ["1,200.00", 120000],
    ["0.01", 1],
    ["12.345", null],
    ["-5", null],
    ["abc", null],
    ["", null],
  ])("%s → %p", (text, expected) => expect(parseAmountToMinor(text, "MYR")).toBe(expected));
});

describe("group ticket sales", () => {
  test("keeps members and named guests, and drops empty emails", () => {
    const input = createSaleInput({
      slug: "chainsaw",
      idempotencyKey: id,
      member_id: id,
      price_id: id,
      location_id: id,
      occurrence_id: id,
      quantity: 2,
      attendees: [{ member_id: id.toUpperCase() }, { guest_name: "  Sara ", guest_email: "" }],
    });
    expect(input.quantity).toBe(2);
    expect(input.attendees).toEqual([{ member_id: id }, { guest_name: "Sara", guest_email: null }]);
  });

  test("rejects bad group input", () => {
    const base = { slug: "chainsaw", idempotencyKey: id, member_id: id, price_id: id, location_id: id };
    expect(() => createSaleInput({ ...base, quantity: 11 })).toThrow();
    expect(() => createSaleInput({ ...base, attendees: [] })).toThrow();
    expect(() => createSaleInput({ ...base, attendees: [{ guest_name: "   " }] })).toThrow();
    expect(() => createSaleInput({ ...base, attendees: [{ member_id: "nope" }] })).toThrow();
  });
});

describe("catalog inputs", () => {
  test("product input keeps contract fields and lowercases location IDs", () => {
    const input = createProductInput({
      slug: "chainsaw",
      name: "Monthly",
      published: true,
      extra: "dropped",
      benefits: [{ name: "Gym", usage_limit: 8, location_id: id.toUpperCase(), extra: "dropped" }],
    });
    expect(input).toEqual({
      slug: "chainsaw",
      kind: "membership",
      name: "Monthly",
      description: null,
      published: true,
      benefits: [{ kind: "gym_access", name: "Gym", usage_limit: 8, location_id: id, program_ids: [], program_kind: null }],
    });
  });

  test("program benefits keep their scope, and passes are allowed", () => {
    const input = createProductInput({
      slug: "chainsaw",
      kind: "pass",
      name: "10 classes",
      benefits: [{ kind: "program_access", name: "Classes", usage_limit: 10, program_ids: [id.toUpperCase()], program_kind: null }],
    });
    expect(input.kind).toBe("pass");
    expect(input.benefits?.[0]).toMatchObject({ kind: "program_access", program_ids: [id] });
    expect(() => createProductInput({ slug: "chainsaw", kind: "ticket", name: "X", benefits: [] })).toThrow();
    expect(() =>
      createProductInput({ slug: "chainsaw", name: "X", benefits: [{ name: "C", kind: "program_access", program_kind: "spin" }] }),
    ).toThrow();
    expect(() =>
      createProductInput({ slug: "chainsaw", name: "X", benefits: [{ name: "C", kind: "program_access", program_ids: ["../x"] }] }),
    ).toThrow();
  });

  test("variants keep their id, name, and benefits, and a blank name is null", () => {
    const input = createProductInput({
      slug: "chainsaw",
      name: "Unlimited",
      variants: [
        { name: "Gym only", benefits: [{ name: "Gym" }] },
        { name: " ", benefits: [{ name: "Gym" }] },
      ],
    });
    expect(input.benefits).toBeUndefined();
    expect(input.variants?.map((variant) => variant.name)).toEqual(["Gym only", null]);
    expect(updateProductInput({ slug: "chainsaw", id, variants: [{ id: id.toUpperCase(), name: "Gym" }] }).variants).toEqual([{ id, name: "Gym" }]);
    expect(
      createProductInput({ slug: "chainsaw", name: "X", variants: [{ benefits: [{ name: "Gym" }], price: { amount_minor: 100, duration_days: 30, extra: 1 } }] }).variants?.[0]?.price,
    ).toEqual({ amount_minor: 100, duration_days: 30 });
    expect(() => createProductInput({ slug: "chainsaw", name: "X", variants: [{ benefits: [{ name: "Gym" }], price: { amount_minor: 1.5, duration_days: 30 } }] })).toThrow();
    expect(() => createProductInput({ slug: "chainsaw", name: "X", variants: [{ benefits: [{ name: "Gym" }], price: { amount_minor: 100, duration_days: 0 } }] })).toThrow();
    expect(() => createProductInput({ slug: "chainsaw", name: "X", variants: [] })).toThrow();
    expect(() => updateProductInput({ slug: "chainsaw", id, variants: [{ id: "../x" }] })).toThrow();
  });

  test("product update sends only changed fields", () => {
    expect(updateProductInput({ slug: "chainsaw", id, published: false })).toEqual({ slug: "chainsaw", id, published: false });
  });

  test("rejects malformed catalog input", () => {
    expect(() => createProductInput({ slug: "chainsaw", name: "X", benefits: "all" })).toThrow();
    expect(() => createProductInput({ slug: "chainsaw", name: "X", benefits: [{ name: "Gym", location_id: "../x" }] })).toThrow();
    expect(() => updatePriceInput({ slug: "chainsaw", id, available: "yes" })).toThrow();
  });
});

describe("forms", () => {
  const field = { label: "Injuries", kind: "text", required: true, highlight: true, options: [], extra: "x" };
  const form = { slug: "chainsaw", name: "Waiver", body: null, asked: "once", on_new_member: true, program_ids: [id], fields: [field], extra: "x" };

  test("a form keeps only contract fields", () => {
    const { extra: _field, ...kept } = field;
    const { extra: _form, ...body } = form;
    expect(formInput(form)).toEqual({ ...body, fields: [kept] } as never);
  });

  test.each([
    ["an unknown time to ask", { asked: "sometimes" }],
    ["a program that is not an id", { program_ids: ["../x"] }],
    ["too many questions", { fields: Array.from({ length: 21 }, () => field) }],
  ])("a form rejects %s", (_name, change) => {
    expect(() => formInput({ ...form, ...change })).toThrow();
  });

  test("answers keep their types and reject anything nested", () => {
    const answers = { slug: "chainsaw", id, form_id: id, version: "v1" };
    const values = { a: "text", b: 2, c: true, d: ["x"] };
    expect(formRecordInput({ ...answers, values })).toEqual({ ...answers, values });
    expect(() => formRecordInput({ ...answers, values: { a: { b: 1 } } })).toThrow();
  });
});

describe("metaobjects", () => {
  test("an entry keeps only contract fields and rejects a path as an id", () => {
    const entry = { slug: "chainsaw", id, entryId: id, updatedAt: "2026-12-14T04:00:00.000Z", values: { a: "Aina" } };
    expect(entryInput({ ...entry, extra: "x" })).toEqual(entry);
    expect(() => entryInput({ ...entry, entryId: "../x" })).toThrow();
    expect(() => entryInput({ ...entry, updatedAt: undefined })).toThrow();
  });

  test("fields on a built-in screen may be empty, and their values say what was read", () => {
    expect(screenFieldsInput({ slug: "chainsaw", screen: "member", updatedAt: null, fields: [], sectionOrder: ["a/b/c"], extra: "x" })).toEqual({ slug: "chainsaw", screen: "member", updatedAt: null, fields: [], sectionOrder: ["a/b/c"] });
    const saved = { slug: "chainsaw", screen: "member" as const, id, updatedAt: null, values: { a: "Blue" } };
    expect(recordFieldsInput({ ...saved, extra: "x" })).toEqual(saved);
    expect(() => recordFieldsInput({ ...saved, updatedAt: undefined })).toThrow();
    expect(() => recordFieldsInput({ ...saved, id: "../x" })).toThrow();
    for (const screen of ["..", ".", "booking", ""]) expect(() => recordFieldsInput({ ...saved, screen })).toThrow();
  });
});
