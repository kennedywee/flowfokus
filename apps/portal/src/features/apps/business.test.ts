import { describe, expect, test } from "bun:test";
import type { Schemas } from "@flowfokus/api";
import { codeUses, startCode } from "./code";
import { appManifest, appProblems, changeText, editApp, fitUses } from "./facts";
import { businessOutline } from "./outline";

const field = { required: false, options: [] };
const manifest: Schemas["AppManifest"] = {
  schema_version: 1,
  name: "Golf club",
  icon: "location",
  objects: [
    {
      type: "buggy",
      name: "Buggy",
      fields: [
        { ...field, id: "number", label: "Number", kind: "text", required: true },
        { ...field, id: "handicap", label: "Handicap", kind: "number" },
        { ...field, id: "member", label: "Player", kind: "reference", reference_target: "member" },
        { ...field, id: "price", label: "Price", kind: "reference", reference_target: "price" },
        { ...field, id: "sale", label: "Sale", kind: "reference", reference_target: "sale" },
      ],
      actions: [
        { id: "rent", label: "Rent", asks: ["member", "price"], sets: [], sale: { member: "member", price: "price", sale: "sale" } },
        { id: "rate", label: "Rate", asks: [], sets: [], updates: [{ record: "member", field: "handicap", from: "handicap" }] },
      ],
    },
  ],
  pages: [
    {
      slug: "tee_sheet",
      title: "Tee sheet",
      blocks: [
        { kind: "table", title: "Golfers", object_type: "$members", columns: ["name", "handicap"], filter: { field: "membership", value: "Active" } },
        { kind: "screen", title: "Tee sheet", object_type: "$sessions", draw: "tee_sheet", reads: [{ as: "bookings", object_type: "$bookings" }] },
      ],
    },
    { slug: "buggies", title: "Buggies", blocks: [{ kind: "metric", title: "All", object_type: "buggy" }] },
  ],
  member_panels: [],
  record_fields: { member: [{ ...field, id: "handicap", label: "Handicap", kind: "number" }] },
  decisions: [{ id: "may_play", label: "Playing rights", asked: "booking", reads: [] }],
  sidebar: { groups: [{ items: [{ app_page: "tee_sheet" }, { page: "members", label: "Golfers" }] }, { label: "Shop", items: [{ app_page: "buggies" }] }] },
  code: "export default { may_play: () => ({ allow: true }), tee_sheet: () => [] };\n",
};
const edit = editApp(manifest, manifest);

describe("an app that shapes the whole business, in the editor", () => {
  test("is kept as it was", () => {
    expect(appManifest(edit)).toEqual(manifest);
    expect(appManifest(fitUses(edit))).toEqual(manifest);
    expect(Object.values(appProblems(edit)).flatMap(Object.keys)).toEqual([]);
  });

  test("loses what points at a removed field or page", () => {
    const [buggy] = edit.objects;
    const less = fitUses({
      ...edit,
      objects: [{ ...buggy!, fields: buggy!.fields.filter(({ key }) => key !== "sale" && key !== "handicap") }],
      pages: edit.pages.slice(0, 1),
    });
    const saved = appManifest(less);
    expect(saved.objects[0]!.actions).toEqual([{ id: "rent", label: "Rent", asks: ["member", "price"], sets: [] }, { id: "rate", label: "Rate", asks: [], sets: [] }]);
    expect(saved.sidebar?.groups).toHaveLength(1);
  });

  test("says in words what it adds and what its code reads", () => {
    const lines = businessOutline(manifest, ({ label, page, app_page }) => label ?? page ?? app_page ?? "");
    expect(lines).toEqual([
      { label: "Member fields", text: "Handicap" },
      { label: "Before a booking", text: "Playing rights" },
      { label: "Sidebar", text: "tee_sheet, Golfers, buggies" },
    ]);
    const uses = codeUses(manifest);
    expect(uses.map(({ name }) => name)).toEqual(["Tee sheet", "Playing rights"]);
    expect(uses[0]!.reads).toContain("Bookings (Name, Member");
    expect(uses[1]!.reads).toContain("Joined, Handicap)");
    const change = { action: "added", parent: null, entry_count: null } as const;
    expect(changeText({ ...change, subject: "record_field", name: "Handicap", parent: "Member" })).toBe("Added field Handicap in Member");
    expect(changeText({ ...change, subject: "decision", name: "Playing rights" })).toBe("Added check Playing rights");
    expect(changeText({ ...change, subject: "sidebar", name: "sidebar" })).toBe("Added sidebar");
  });

  test("starts with a function for each decision", async () => {
    const { default: app } = (await import(`data:text/javascript;base64,${btoa(startCode(edit))}`)) as { default: Record<string, (input: object) => unknown> };
    expect(app.may_play!({})).toEqual({ allow: true });
  });
});
