import { expect, test } from "bun:test";
import { budgetText, changeStateText, destinationText, problemText, stepText } from "./facts";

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
