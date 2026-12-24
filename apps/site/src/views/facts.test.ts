import { describe, expect, test } from "bun:test";
import type { Schemas } from "@flowfokus/api";
import { siteViewData, splitAnswers } from "./facts";

const columns: Schemas["PageTable"]["columns"] = [
  { id: "number", label: "Number", kind: "text" },
  { id: "class", label: "Class", kind: "reference" },
];
const rows: Schemas["PageTable"]["rows"] = [{ number: "A1", class: "Yoga" }, { number: "A2" }];
const page = { table: { columns, rows } };

describe("the data of a view on the site", () => {
  test("names each entry and has nothing for a visitor to change", () => {
    expect(siteViewData(page, { kind: "signed_out" })).toEqual({
      entries: [
        { id: "1", name: "A1", values: { number: "A1", class: "Yoga" }, names: { class: "Yoga" }, actions: [] },
        { id: "2", name: "A2", values: { number: "A2" }, names: {}, actions: [] },
      ],
      own: [],
      signedIn: false,
      canRequest: false,
    });
  });

  test("gives a member their own entries with real ids and actions", () => {
    const table = { columns, rows: [{ number: "A2" }], entries: [{ id: "e2", available_actions: ["extend"] }], actions: [], request: null } as unknown as Schemas["MemberPage"];
    expect(siteViewData(page, { kind: "table", table })).toMatchObject({ own: [{ id: "e2", name: "A2", actions: ["extend"] }], signedIn: true, canRequest: false });
  });
});

describe("the answers of a view", () => {
  const asks = [{ id: "until" }, { id: "days" }] as Schemas["FormField"][];

  test("leave out what the page does not ask", () => {
    expect(splitAnswers(asks, { until: "2027-01-31", days: 2, status: "Free" })).toEqual({ values: { until: "2027-01-31", days: 2 }, draft: { until: "2027-01-31", days: "2" }, isComplete: true });
  });

  test("open the question when one is missing", () => {
    expect(splitAnswers(asks, { days: 0 })).toEqual({ values: { days: 0 }, draft: { days: "0" }, isComplete: false });
    expect(splitAnswers(asks, undefined).isComplete).toBe(false);
  });
});
