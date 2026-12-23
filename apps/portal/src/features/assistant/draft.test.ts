import { expect, test } from "bun:test";
import { parseAssistantPanel } from "../../lib/validate";
import { draftForm, formBody } from "../forms/facts";
import { draftObject, objectBody } from "../objects/facts";
import { checkDraft, draftProduct, productFields } from "../products/facts";
import { fillWizard, reachableStep, type WizardDraft } from "../programs/wizard";
import { draftKey, readDraftSearch } from "./draft";

const blank: WizardDraft = {
  program: { name: "", kind: "group_class", locationId: "l", hostIds: [], duration: "60", capacity: "12", description: "", published: false },
  schedule: { on: true, date: "2026-01-05", time: "18:30", weeks: "4", weekdays: [1] },
  ticket: { on: true, rows: [{ key: "k", label: "", amount: "" }] },
};
const yoga = { name: "Yoga", kind: "group_class", description: null, capacity: 10, duration_minutes: 45, schedule: null, tickets: [] } as const;

test("an address names one page of one chat", () => {
  const draft = draftKey("12", { id: 3 });
  expect(readDraftSearch({ draft })).toEqual({ draft });
  for (const wrong of ["12", "12-3-4", "a-1", "../1-2", 12, undefined]) expect(readDraftSearch({ draft: wrong })).toEqual({});
});

test("forms and metaobjects save what the assistant filled in", () => {
  const fields = [{ label: "Size", kind: "choice" as const, required: false, highlight: false, options: ["S", "M"] }];
  expect(formBody(draftForm({ name: "Shirts", asked: "never", fields }))).toEqual({
    name: "Shirts", body: null, asked: "never", on_new_member: false, program_ids: [], fields,
  });
  expect(objectBody(draftObject({ name: "Shirts", fields }))).toEqual({ name: "Shirts", fields });
});

test("a product without a price waits for one", () => {
  const benefits = [{ kind: "program_access" as const, name: "Classes", usage_limit: 10, program_kind: "group_class" as const }];
  const draft = (amount: string | null) =>
    draftProduct({ name: "Ten classes", kind: "pass", description: null, variants: [{ name: null, amount, duration_days: 90, benefits }] });
  expect(Object.keys(checkDraft(draft(null), "MYR"))).toEqual(["price"]);
  expect(checkDraft(draft("120.50"), "MYR")).toEqual({});
  expect(productFields(draft("120.50"), "MYR").variants[0]).toMatchObject({
    price: { amount_minor: 12050, duration_days: 90 },
    benefits: [{ ...benefits[0], program_ids: [] }],
  });
});

test("a program opens at the first step that needs the person", () => {
  expect(fillWizard(blank, { ...yoga, tickets: [] })).toMatchObject({
    program: { name: "Yoga", capacity: "10", duration: "45", locationId: "l" },
    schedule: { on: false },
    ticket: { on: false },
  });
  const step = (amount: string | null) => reachableStep("review", fillWizard(blank, { ...yoga, tickets: [{ name: "Drop-in", amount }] }), "MYR");
  expect([step("25"), step(null)]).toEqual(["review", "ticket"]);
});

test("the panel ignores a stored state that it cannot read", () => {
  const closed = { open: false, chatId: null, opened: null };
  expect([undefined, "{", "null", '{"open":"yes","chatId":"../1"}'].map(parseAssistantPanel)).toEqual([closed, closed, closed, closed]);
  expect(parseAssistantPanel('{"open":true,"chatId":"4","opened":2}')).toEqual({ open: true, chatId: "4", opened: 2 });
});
