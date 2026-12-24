import { expect, test } from "bun:test";
import { budgetText, changeStateText, destinationText, problemText, stepText, withoutRepeatedSteps } from "./facts";

test("names a step, and says when it did not work", () => {
  expect(stepText({ tool: "create_app_draft", state: "done" })).toBe("Saved a new draft");
  expect(stepText({ tool: "save_app_draft", state: "failed" })).toBe("Saving the draft did not work");
  expect(stepText({ tool: "save_app_draft", state: "running" })).toBe("Saving the draft…");
  expect(stepText({ tool: "a_newer_tool", state: "done" })).toBe("Used a tool");
});

test("a problem that this portal does not know reads as a failed answer", () => {
  expect(problemText("a_newer_problem")).toBe(problemText("failed"));
});

test("shows the spent part of the budget, never more than the limit", () => {
  expect(budgetText({ spent_usd_minor: 1040, limit_usd_minor: 1000 })).toBe(budgetText({ spent_usd_minor: 1000, limit_usd_minor: 1000 }));
  expect(budgetText({ spent_usd_minor: 8, limit_usd_minor: 1000 })).toContain("0.08");
});

test("offers a draft to open again, not a page of the sidebar", () => {
  expect(["new_form", "members", undefined].map(destinationText)).toEqual(["Open the form draft", null, null]);
});

test("names the state of an answered change only", () => {
  expect(["waiting", "done", "failed", "dismissed"].map(changeStateText)).toEqual([null, "Done", "Not done", "Dismissed"]);
});

test("shows a step that repeats once, and a failed one only when it was not tried again", () => {
  const step = (id: number, tool: string, state: "running" | "done" | "failed") => ({ id, kind: "step" as const, tool, state, change: null });
  const messages = [
    step(1, "total_records", "done"),
    step(2, "read_records", "done"),
    step(3, "read_records", "done"),
    step(4, "read_records", "running"),
    { id: 5, kind: "assistant" as const, tool: null, state: "done" as const, change: null },
    step(6, "read_records", "done"),
    step(7, "read_records", "failed"),
    step(8, "read_records", "done"),
  ];
  expect(withoutRepeatedSteps(messages).map(({ id }) => id)).toEqual([1, 4, 5, 8]);
  const person = { id: 12, kind: "person" as const, tool: null, state: "done" as const, change: null };
  const tries = [step(10, "change_shape", "failed"), step(11, "change_shape", "failed"), person, step(13, "change_shape", "done")];
  expect(withoutRepeatedSteps(tries).map(({ id }) => id)).toEqual([11, 12, 13]);
  expect(withoutRepeatedSteps([step(1, "read_records", "done"), step(2, "read_records", "failed")]).map(({ id }) => id)).toEqual([1, 2]);
});

test("shows every change, also when one message prepares two", () => {
  const change = { id: "a", title: "Change a program", facts: [], destructive: false, state: "waiting" as const, problem: null };
  const card = { kind: "step" as const, tool: "propose_change", state: "done" as const };
  const messages = [
    { ...card, id: 1, change },
    { ...card, id: 2, change: { ...change, id: "b" } },
  ];
  expect(withoutRepeatedSteps(messages)).toEqual(messages);
});
