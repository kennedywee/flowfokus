import { describe, expect, test } from "bun:test";
import { formatMoney } from "../../lib/format";
import { createdFacts, parseWizardStep, reachableStep, stepErrors, ticketSummary, type WizardDraft } from "./wizard";

function draft(change: { program?: Partial<WizardDraft["program"]>; schedule?: Partial<WizardDraft["schedule"]>; ticket?: Partial<WizardDraft["ticket"]> } = {}): WizardDraft {
  return {
    program: {
      name: "Yoga Flow",
      kind: "group_class",
      locationId: "loc-1",
      hostIds: [],
      duration: "60",
      capacity: "12",
      description: "",
      published: false,
      ...change.program,
    },
    schedule: { on: true, date: "2026-12-14", time: "18:30", weeks: "4", weekdays: [1], ...change.schedule },
    ticket: { on: true, label: "Drop-in", amount: "25", ...change.ticket },
  };
}

describe("new program wizard", () => {
  test("the step in the URL must be a known step", () => {
    expect(parseWizardStep("ticket")).toBe("ticket");
    expect(parseWizardStep("publish")).toBeUndefined();
    expect(parseWizardStep(undefined)).toBeUndefined();
  });

  test("details need a name", () => {
    expect(stepErrors("details", draft({ program: { name: " " } }), "MYR").name).toBeTruthy();
    expect(stepErrors("details", draft(), "MYR")).toEqual({});
  });

  test("a skipped schedule or ticket has no errors", () => {
    expect(stepErrors("schedule", draft({ schedule: { on: false, time: "" } }), "MYR")).toEqual({});
    expect(stepErrors("ticket", draft({ ticket: { on: false, label: "", amount: "" } }), "MYR")).toEqual({});
  });

  test("a ticket needs a name and a price", () => {
    const errors = stepErrors("ticket", draft({ ticket: { label: "", amount: "abc" } }), "MYR");
    expect(errors.label).toBeTruthy();
    expect(errors.amount).toBeTruthy();
  });

  test("staff cannot skip past a step with errors", () => {
    const fresh = draft({ program: { name: "" }, ticket: { label: "", amount: "" } });
    expect(reachableStep(undefined, fresh, "MYR")).toBe("kind");
    expect(reachableStep("review", fresh, "MYR")).toBe("details");
    expect(reachableStep("review", draft({ ticket: { label: "" } }), "MYR")).toBe("ticket");
    expect(reachableStep("review", draft({ ticket: { on: false, label: "" } }), "MYR")).toBe("review");
    expect(reachableStep("details", draft(), "MYR")).toBe("details");
  });

  test("the review and the toast name what was set up", () => {
    expect(ticketSummary(draft().ticket, "MYR")).toBe(`Drop-in · ${formatMoney(2500, "MYR")}`);
    expect(createdFacts(draft(), true)).toBe("4 sessions · Drop-in on sale · Published");
    expect(createdFacts(draft({ schedule: { on: false }, ticket: { on: false } }), false)).toBe("Staff only");
  });
});
