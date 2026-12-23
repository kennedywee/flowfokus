import { describe, expect, test } from "bun:test";
import { arrangeSections, changeText, type Schemas } from "@flowfokus/api";
import { codeUses, startCode } from "./code";
import { newField } from "../forms/facts";
import { addItem, chooseReads, newCheck, startSidebar, unusedPages } from "./business";
import { appManifest, appProblems, blockObjects, editApp, fitUses, newPage } from "./facts";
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
      { part: "objects", label: "Member fields", text: "Handicap" },
      { part: "checks", label: "Before a booking", text: "Playing rights" },
      { part: "sidebar", label: "Sidebar", text: "tee_sheet, Golfers, buggies" },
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

  test("adds a field, a check, and a page, and saves them under new names", () => {
    const belt = { ...newField(), key: "belt", label: " Belt " };
    const check = { ...newCheck(), key: "new", label: "May play", asked: "sale" as const, reads: chooseReads([], ["buggy", "$bookings"], blockObjects(edit)) };
    const page = { ...newPage(edit.objects[0]), key: "new-page", title: "Greens" };
    const pages = [...edit.pages, page];
    const [main, shop] = edit.business.sidebar;
    const saved = appManifest(
      fitUses({
        ...edit,
        pages,
        business: {
          ...edit.business,
          recordFields: { ...edit.business.recordFields, program: [belt] },
          checks: [...edit.business.checks, check],
          sidebar: [main!, { ...shop!, label: "", items: addItem(shop!.items, unusedPages(edit.business.sidebar, pages)) }],
        },
      }),
    );
    expect(saved.record_fields).toEqual({ ...manifest.record_fields, program: [{ ...field, id: "belt", label: "Belt", kind: "text" }] });
    expect(saved.decisions?.[1]).toEqual({ id: "may-play", label: "May play", asked: "sale", reads: [{ as: "buggy", object_type: "buggy" }, { as: "bookings", object_type: "$bookings" }] });
    expect(saved.sidebar?.groups[1]).toEqual({ items: [{ app_page: "buggies" }, { app_page: "greens" }] });
  });

  test("keeps the name that the code uses for records it already reads", () => {
    const before = [{ as: "carts", object_type: "buggy" }];
    expect(chooseReads(before, ["$members", "buggy"], blockObjects(edit))).toEqual([{ as: "members", object_type: "$members" }, ...before]);
  });

  test("starts a sidebar with the usual pages, and loses it with the last group", () => {
    const groups = startSidebar(edit.pages);
    expect(groups.map(({ items }) => items.length)).toEqual([5, 2, 4]);
    expect(unusedPages(groups, edit.pages)).toEqual([]);
    expect(appManifest({ ...edit, business: { ...edit.business, sidebar: [] } })).not.toHaveProperty("sidebar");
  });

  test("arranges the page of a record, and keeps only what differs from the usual order", () => {
    expect(appManifest(edit)).not.toHaveProperty("record_pages");
    const { recordPages } = edit.business;
    const [timeline, holds, ...others] = recordPages.member;
    const member = [holds!, { ...timeline!, hidden: true }, ...others];
    const arranged = { ...edit, business: { ...edit.business, recordPages: { ...recordPages, member } } };
    const saved = appManifest(arranged);
    expect(Object.keys(saved.record_pages ?? {})).toEqual(["member"]);
    expect(saved.record_pages?.member?.slice(0, 3)).toEqual([{ section: "holds" }, { section: "timeline", hidden: true }, { section: "sales" }]);
    expect(appManifest(editApp(saved, saved))).toEqual(saved);
    expect(businessOutline(saved, () => "page").at(-1)).toEqual({ part: "sidebar", label: "Arranged", text: "Member page" });
    expect(appManifest({ ...arranged, business: { ...arranged.business, sidebar: [] } })).not.toHaveProperty("record_pages");
    expect(changeText({ action: "changed", subject: "record_page", name: "member page", parent: null, entry_count: null })).toBe("Changed layout of the member page");
  });

  test("shows a section that the layout does not name after the others, and never hides a kept one", () => {
    const sections = arrangeSections("sale", { sale: [{ section: "activity" }, { section: "payments", hidden: true }] });
    expect(sections.map(({ id, hidden }) => [id, hidden])).toEqual([["activity", false], ["payments", false], ["items", false], ["apps", false]]);
  });

  test("loses the columns and updates of a removed field, and what a check reads of a removed object", () => {
    const checks = [{ ...edit.business.checks[0]!, reads: [{ as: "buggies", object_type: "buggy" }] }];
    const saved = appManifest(fitUses({ ...edit, business: { ...edit.business, checks, recordFields: { member: [], program: [], sale: [] } } }));
    expect(saved.pages[0]!.blocks[0]).toMatchObject({ columns: ["name"] });
    expect(saved.objects[0]!.actions?.[1]).not.toHaveProperty("updates");
    expect(saved.decisions?.[0]?.reads).toHaveLength(1);
    expect(appManifest(fitUses({ ...edit, objects: [], business: { ...edit.business, checks } })).decisions?.[0]?.reads).toEqual([]);
  });

  test("locks the kind of a live field only, and names what is not finished", () => {
    expect(edit.business.recordFields.member[0]).toHaveProperty("id", "handicap");
    expect(editApp(manifest, null).business.recordFields.member[0]).not.toHaveProperty("id");
    const business = { ...edit.business, checks: [{ ...newCheck(), key: "new" }], recordFields: { ...edit.business.recordFields, sale: [{ ...newField(), key: "blank" }] } };
    expect(appProblems({ ...edit, business })).toMatchObject({ checks: { new: "Enter a name, for example Playing rights" }, objects: { "$sales/blank": "Enter a field name" } });
  });

  test("starts with a function for each decision", async () => {
    const { default: app } = (await import(`data:text/javascript;base64,${btoa(startCode(edit))}`)) as { default: Record<string, (input: object) => unknown> };
    expect(app.may_play!({})).toEqual({ allow: true });
    expect(startCode(edit)).toContain('"Joined": "joined_on", "Handicap": "handicap" }');
  });

  test("starts with code that runs, whatever the name of a record is", async () => {
    const reads = [{ as: "today", object_type: "buggy" }, { as: "class", object_type: "$sales" }, { as: "member", object_type: "buggy" }];
    const checks = [{ ...edit.business.checks[0]!, asked: "sale" as const, reads }];
    const code = startCode({ ...edit, business: { ...edit.business, checks } });
    const { default: app } = (await import(`data:text/javascript;base64,${btoa(code)}`)) as { default: Record<string, (input: object) => unknown> };
    expect(app.may_play!({})).toEqual({ allow: true });
    expect(code).toContain('"today": { "Number": "number"');
    expect(code).toMatch(/"class": \{ "/);
    expect(code).toContain('"records.member": { "Number"');
  });
});
