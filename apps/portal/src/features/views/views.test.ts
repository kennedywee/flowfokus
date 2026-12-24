import { describe, expect, test } from "bun:test";
import { readViewCss, type Schemas, scopeClasses } from "@flowfokus/api";
import { appManifest, editApp } from "../apps/facts";
import { findEntry, lacksValue, mergeValues, needsQuestion, placeSchedule, planTogether, type Source, timeOf, viewData } from "./facts";
import { listDays } from "@flowfokus/api";

const entry = (id: string, values: Schemas["FormValues"], references = {}): Schemas["ObjectEntry"] =>
  ({ id, display_name: `Name ${id}`, values, references, available_actions: ["rent"] }) as unknown as Schemas["ObjectEntry"];
const source = (as: string, entries: Schemas["ObjectEntry"][]) => ({ as, table: { entries, fields: [], actions: [] } }) as unknown as Source;

describe("the data of a view", () => {
  const sources = [source("entries", [entry("1", { status: "Free" }, { member: { name: "Mia" } })]), source("rooms", [entry("2", {})])];

  test("splits the entries from what it reads", () => {
    const { entries, records } = viewData({ sources });
    expect(entries).toEqual([{ id: "1", name: "Name 1", values: { status: "Free" }, names: { member: "Mia" }, actions: ["rent"] }]);
    expect(Object.keys(records)).toEqual(["rooms"]);
    expect(findEntry(sources, "2")?.entry.id).toBe("2");
    expect(findEntry(sources, "3")).toBeNull();
  });

  test("hides the real ids in the preview of a public page", () => {
    expect(viewData({ sources: [source("entries", [entry("real", {})])], public: true })).toMatchObject({ entries: [{ id: "1" }], own: [], signedIn: false });
  });

  test("empties a field with null, and asks for what is missing", () => {
    expect(mergeValues({ a: "x", b: "y" }, { a: null, c: 0 })).toEqual({ b: "y", c: 0 });
    const action = { asks: ["member"] } as Schemas["AppAction"];
    expect(needsQuestion(action, {})).toBe(true);
    expect(needsQuestion(action, { member: "m" })).toBe(false);
    expect(needsQuestion({ ...action, sale: { member: "member", price: "price", sale: "sale" } } as Schemas["AppAction"], { member: "m" })).toBe(true);
    expect(lacksValue([{ id: "name", required: true } as Schemas["FormField"]], {})).toBe(true);
  });
});

describe("changes that go together", () => {
  const table = { object_id: "o", object_name: "Bed", fields: [{ id: "name", required: true }], actions: [{ id: "rent", label: "Rent", asks: [] }, { id: "free", label: "Free", asks: ["why"] }], entries: [entry("1", { bed: "A" }), entry("2", {})] };
  const sources = [{ as: "entries", table }] as unknown as Source[];

  test("become one request, with the version only on the first change of an entry", () => {
    const [first] = table.entries;
    first!.updated_at = "now";
    expect(planTogether(sources, [{ change: { id: "1" }, values: { bed: null, side: 0 } }, { change: { id: "1" }, values: { bed: "B" } }, { run: { id: "2" }, action: "rent" }, { add: "entries", values: { name: "C" } }])).toEqual({
      ok: true,
      changes: [
        { kind: "change", object_id: "o", entry_id: "1", values: { side: 0 }, clear: ["bed"], updated_at: "now" },
        { kind: "change", object_id: "o", entry_id: "1", values: { bed: "B" }, clear: [] },
        { kind: "run", object_id: "o", entry_id: "2", action_id: "rent", values: {} },
        { kind: "add", object_id: "o", values: { name: "C" } },
      ],
    });
  });

  test("are refused as a whole when one cannot run without a question", () => {
    expect(planTogether(sources, Array.from({ length: 51 }, () => ({ change: { id: "1" } })))).toEqual({ ok: false, problem: "At most 50 changes fit in one step" });
    const problems = [[], [{ change: { id: "9" } }], [{ run: { id: "1" }, action: "free" }], [{ add: "entries" }], [{ run: { id: "1" }, action: "rent" }, "x"]].map((steps) => planTogether(sources, steps).ok);
    expect(problems).toEqual([false, false, false, false, false]);
  });
});

describe("a schedule", () => {
  test("grows to show an early item, and puts items that overlap side by side", () => {
    const item = { column: "a", title: "x" };
    const { first, last, spans } = placeSchedule(
      [{ ...item, id: "1", start: "07:30", end: "08:30" }, { ...item, id: "2", start: "08:00", end: "09:00" }, { ...item, id: "3", start: "23:30", end: "00:30" }],
      "09:00",
      "18:00",
    );
    expect([first, last]).toEqual([7, 24]);
    expect(spans.map(({ lanes }) => lanes)).toEqual([2, 2, 1]);
  });

  test("steps by a quarter of an hour, and lists days over a month", () => {
    expect(timeOf(547)).toBe("09:00");
    expect(listDays("2026-12-31", 2)).toEqual(["2026-12-31", "2027-01-01"]);
  });
});

test("the css of a view stays in the view", () => {
  expect(scopeClasses("door  free")).toBe("v-door v-free");
  expect(readViewCss(".door:hover { margin: 0.5em }")).toEqual({ ok: true, css: "@scope (.app-view) { .v-door:hover { margin: 0.5em } }" });
  expect(readViewCss("} body { display: none").ok).toBe(false);
  expect(readViewCss('@import "https://example.com/a.css"').ok).toBe(false);
});

test("the editor keeps a view, and drops its source with the last block that shows it", () => {
  const manifest: Schemas["AppManifest"] = {
    schema_version: 1,
    name: "Lockers",
    icon: "item",
    objects: [{ type: "locker", name: "Locker", fields: [{ id: "number", label: "Number", kind: "text", required: true, options: [] }] }],
    pages: [{ slug: "wall", title: "Wall", blocks: [{ kind: "view", title: "Wall", object_type: "locker", view: "wall", reads: [{ as: "members", object_type: "$members" }] }] }],
    member_panels: [],
    views: [{ id: "wall", source: "export default () => null" }],
  };
  const edit = editApp(manifest, null);
  expect(appManifest(edit)).toMatchObject({ pages: manifest.pages, views: manifest.views });
  const without = { ...edit, pages: edit.pages.map((page) => ({ ...page, blocks: page.blocks.map((block) => ({ ...block, kind: "metric" as const })) })) };
  expect(appManifest(without).views).toBeUndefined();
});
