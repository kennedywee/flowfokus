import { describe, expect, test } from "bun:test";
import type { Schemas } from "@flowfokus/api";
import { appAutomations, latestRuns } from "./automationList";

const app: Schemas["AppSummary"] = { id: "a", slug: "a", name: "Lockers", icon: "item", revision: 1, live_version: 1, has_draft: true, archived_at: null, updated_at: "" };
const manifest = (automations: Schemas["AppAutomation"][]): Schemas["AppManifest"] => ({
  schema_version: 1,
  name: "Lockers",
  icon: "item",
  objects: [
    {
      type: "locker",
      name: "Locker",
      fields: [{ id: "until", label: "Rented until", kind: "date", required: false, options: [] }],
      actions: [{ id: "release", label: "Release", asks: [], sets: [] }],
      automations,
    },
  ],
  pages: [],
  member_panels: [],
});
const on = (id: string, days: number): Schemas["AppAutomation"] => ({ id, start: { kind: "date", field: "until", days }, action: "release" });

describe("the list of automations", () => {
  test("shows what runs now, then what only a draft has", () => {
    const listed = appAutomations({
      app,
      live: manifest([on("one", 1), on("two", 0)]),
      draft: manifest([on("one", 7), on("three", -2), { id: "four", start: { kind: "added" }, action: "release" }]),
    });
    expect(listed.map(({ name, live }) => [name, live])).toEqual([
      ["Release 1 day after Rented until", true],
      ["Release on Rented until", true],
      ["Release 2 days before Rented until", false],
      ["Release when an entry is added", false],
    ]);
    const adds: Schemas["AppFill"][] = [{ field: "until", value: "today" }];
    const started = manifest([
      { id: "a", start: { kind: "booking.confirmed", first: true }, adds },
      { id: "b", start: { kind: "booking.cancelled", programs: ["x"] }, action: "release", match: "until" },
      { id: "c", start: { kind: "sale.paid", products: ["x"] }, adds },
    ]);
    expect(appAutomations({ app, live: started, draft: null }).map(({ name }) => name)).toEqual([
      "Add an entry when a first booking is made",
      "Release when a booking is cancelled for chosen programs",
      "Add an entry when a sale is paid for chosen products",
    ]);
    expect(appAutomations({ app, live: null, draft: null })).toEqual([]);
  });

  test("puts the runs of every app and of the business in one history, newest first", () => {
    const run = (id: string, ran_at: string) => ({ id, ran_at, automation: "", object_name: "", entry_name: "", error: null });
    const own = (id: string, created_at: string): Schemas["AutomationRun"] => ({
      id,
      created_at,
      automation_id: "",
      automation: "",
      member: { id: "", name: "" },
      status: "done",
      error: null,
      finished_at: null,
      steps: [],
    });
    const apps = [run("b", "2026-12-20T00:00:00Z"), run("d", "2026-12-18T00:00:00Z")];
    const found = latestRuns(apps, [own("a", "2026-12-21T00:00:00Z"), own("c", "2026-12-19T00:00:00Z")]);
    expect(found.map(({ kind, run: { id } }) => [kind, id])).toEqual([["own", "a"], ["app", "b"], ["own", "c"], ["app", "d"]]);
  });
});
