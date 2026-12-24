import { describe, expect, test } from "bun:test";
import { changeText, type Schemas } from "@flowfokus/api";
import { newField } from "../forms/facts";
import {
  appErrorText,
  appManifest,
  appProblems,
  appState,
  
  editApp,
  fitUses,
  openFirst,
  pageFields,
  newPanel,
  memberActions, newSitePage,
  siteFields,
  type SitePageEdit,
} from "./facts";
import { filterOptions } from "./logic";

const field = { required: false, options: [] };
const manifest: Schemas["AppManifest"] = {
  schema_version: 1,
  name: "Lockers",
  icon: "item",
  objects: [
    {
      type: "locker",
      name: "Locker",
      fields: [
        { ...field, id: "number", label: "Number", kind: "text", required: true },
        { ...field, id: "status", label: "Status", kind: "choice", options: ["Free", "Rented"] },
        { ...field, id: "paid", label: "Paid", kind: "checkbox" },
        { ...field, id: "member", label: "Member", kind: "reference", reference_target: "member" },
      ],
    },
  ],
  pages: [
    {
      slug: "lockers",
      title: "Lockers",
      blocks: [
        { kind: "metric", title: "Free", object_type: "locker", filter: { field: "status", value: "Free" } },
        { kind: "table", title: "Unpaid", object_type: "locker", columns: ["number", "status"], filter: { field: "paid", value: false } },
      ],
    },
  ],
  member_panels: [{ title: "Lockers", object_type: "locker", reference_field: "member", columns: ["number"] }],
};

describe("the app editor", () => {
  test("saves an unchanged app as it was", () => {
    expect(appManifest(editApp(manifest, manifest))).toEqual(manifest);
  });

  test("locks the type of a field once it was live", () => {
    const lockedIn = (live: typeof manifest | null) => editApp(manifest, live).objects[0]!.fields.filter(({ id }) => id !== undefined);
    expect(lockedIn(manifest)).toHaveLength(4);
    expect(lockedIn(null)).toEqual([]);
  });

  test("lets pages forget a field that was removed", () => {
    const edit = editApp(manifest, manifest);
    const [locker] = edit.objects;
    const fields = locker!.fields.filter(({ key }) => key !== "status");
    const next = fitUses({ ...edit, objects: [{ ...locker!, fields }] });
    expect(next.pages[0]!.blocks.map(({ columns }) => columns)).toEqual([[], ["number"]]);
    expect(appProblems(next).pages).toEqual({ [next.pages[0]!.blocks[0]!.key]: "Choose which entries to show" });
  });

  test("starts a blank app that only needs names", () => {
    const edit = editApp(null, null);
    expect(appProblems(edit).app).toEqual({ name: "Enter a name, for example Locker rentals" });
    const [object] = edit.objects;
    const named = { ...edit, name: "Kit", objects: [{ ...object!, name: "Gloves" }] };
    const [page] = named.pages;
    named.pages = [
      { ...page!, title: "Écran", blocks: [{ ...page!.blocks[0]!, title: "All" }] },
      { ...page!, key: "second", title: "Ecran", blocks: [{ ...page!.blocks[0]!, title: "All" }] },
    ];
    expect(appProblems(named)).toEqual({ app: {}, objects: {}, rules: {}, actions: {}, automations: {}, checks: {}, code: {}, pages: {}, panels: {}, sidebar: {}, site: {} });
    expect(appManifest(named).pages.map(({ slug }) => slug)).toEqual(["ecran", "ecran-2"]);
  });

  test("names what is not finished in each part", () => {
    const edit = editApp(manifest, manifest);
    const [locker] = edit.objects;
    const age = { ...newField(), label: "Age", kind: "number" as const };
    const broken = fitUses({ ...edit, objects: [{ ...locker!, fields: [age] }] });
    const problems = appProblems(broken);
    expect(Object.values(problems.objects)).toEqual(["Add a short text field to name each entry"]);
    expect(Object.values(problems.pages)).toEqual(["Choose which entries to show", "Choose which entries to show"]);
    expect(Object.values(problems.panels)).toEqual(["Choose an object with a Member, Program, or Sale field"]);
  });

  test("keeps the problems of two objects apart when their fields share an ID", () => {
    const edit = editApp(manifest, manifest);
    const [locker] = edit.objects;
    const fields = locker!.fields.map((item) => (item.key === "number" ? { ...item, label: "" } : item));
    const objects = [{ ...locker!, fields }, { ...locker!, type: "number" }];
    expect(appProblems({ ...edit, objects }).objects).toEqual({ "locker/number": "Enter a field name" });
  });

  test("offers a filter for each choice and each side of a tick box", () => {
    const [locker] = editApp(manifest, manifest).objects;
    expect(filterOptions(locker).map(({ label }) => label)).toEqual(["Every entry", "Status: Free", "Status: Rented", "Paid: Yes", "Paid: No"]);
    expect(pageFields(locker).map(({ key }) => key)).toEqual(["member"]);
    expect(newPanel(locker!)).toMatchObject({ referenceField: "member", columns: ["number", "status", "paid"] });
  });
});

describe("sections on built-in pages", () => {
  test("puts each section on the page of the record that its field points at", () => {
    const target = (id: string, reference_target: "program" | "sale") => ({ id, label: id, kind: "reference" as const, required: false, options: [], reference_target });
    const [locker] = manifest.objects;
    const panel = (reference_field: string) => ({ title: reference_field, object_type: "locker", reference_field, columns: ["number"] });
    const wide = {
      ...manifest,
      objects: [{ ...locker!, fields: [...locker!.fields, target("class", "program"), target("order", "sale")] }],
      program_panels: [panel("class")],
      sale_panels: [panel("order")],
    };
    const edit = editApp(wide, wide);
    expect(appManifest(edit)).toMatchObject({ member_panels: manifest.member_panels, program_panels: [panel("class")], sale_panels: [panel("order")] });
    const visits = { title: "Visits", object_type: "$bookings", reference_field: "member", columns: ["name"], view: "visits", reads: [{ as: "sales", object_type: "$sales" }] };
    const views = [{ id: "visits", source: "x" }];
    expect(appManifest(editApp({ ...manifest, member_panels: [visits], views }, null))).toMatchObject({ member_panels: [visits], views });
    const six = Array.from({ length: 6 }, (_, index) => ({ ...edit.panels[1]!, key: `p${index}` }));
    expect(appProblems({ ...edit, panels: six }).panels).toEqual({ p5: "Show at most 5 sections on the program page" });
  });
});

describe("pages on the public site", () => {
  const page = {
    slug: "lockers",
    title: "Lockers",
    object_type: "locker",
    columns: ["number", "status"],
    filter: { field: "status", value: "Free" },
    own_entries: { member_field: "member", columns: ["number"] },
  };

  test("saves them as they were, and leaves them out when there are none", () => {
    const wide = { ...manifest, site_pages: [page, { slug: "all", title: "All", object_type: "locker", columns: ["number"] }] };
    expect(appManifest(editApp(wide, wide))).toEqual(wide);
    expect(appManifest(editApp(manifest, manifest))).not.toHaveProperty("site_pages");
  });

  test("offers no field that points at a member, and starts with only the name", () => {
    const [locker] = editApp(manifest, manifest).objects;
    expect(siteFields(locker).map(({ key }) => key)).toEqual(["number", "status", "paid"]);
    expect(newSitePage(locker)).toMatchObject({ title: "Locker", columns: ["number"], memberField: "none" });
  });

  test("gives a new page its own address and names what is not finished", () => {
    const edit = editApp({ ...manifest, site_pages: [page] }, manifest);
    const [first] = edit.sitePages;
    const added = { ...newSitePage(edit.objects[0]), key: "new", title: "Lockers" };
    expect({ ...first!, view: "map", ...newSitePage(edit.objects[0]) }.view).toBeUndefined();
    expect(appManifest({ ...edit, sitePages: [first!, added] }).site_pages?.map(({ slug }) => slug)).toEqual(["lockers", "lockers-2"]);
    const [locker] = edit.objects;
    const withoutMember = fitUses({ ...edit, objects: [{ ...locker!, fields: locker!.fields.filter(({ key }) => key !== "member") }] });
    expect(appProblems(withoutMember).site).toEqual({ lockers: "Choose a Member field" });
    expect(appProblems({ ...edit, sitePages: [{ ...added, columns: [] }] }).site).toEqual({ new: "Choose at least one column" });
  });
});

describe("what members can do on a public page", () => {
  const page = { slug: "lockers", title: "Lockers", object_type: "locker", columns: ["number"], own_entries: { member_field: "member", columns: ["number"], actions: ["extend"] } };
  const [locker] = manifest.objects;
  const wide: typeof manifest = {
    ...manifest,
    objects: [{ ...locker!, actions: [{ id: "extend", label: "Extend", asks: ["status"], sets: [] }, { id: "rename", label: "Rename", asks: ["number"], sets: [] }, { id: "give", label: "Give", asks: ["member"], sets: [] }] }],
    site_pages: [page],
  };

  test("is saved as it was, and leaves with the action", () => {
    const edit = editApp(wide, wide);
    expect(appManifest(edit)).toEqual(wide);
    const [object] = edit.objects;
    const less = fitUses({ ...edit, objects: [{ ...object!, actions: object!.actions.slice(1) }] });
    expect(appManifest(less).site_pages?.[0]?.own_entries).toEqual({ member_field: "member", columns: ["number"] });
  });

  test("offers no action that picks a record or changes public text", () => {
    const edit = editApp(wide, wide);
    expect(memberActions(edit, "locker").map(({ label }) => label)).toEqual(["Extend"]);
    const [first] = edit.sitePages;
    const all = { ...edit, sitePages: [{ ...first!, memberActions: edit.objects[0]!.actions.map(({ key }) => key) }] };
    expect(appProblems(all).site).toEqual({ lockers: "Members cannot use Rename" });
  });

  test("names a new action once it has an id", () => {
    const edit = editApp(wide, wide);
    const [object] = edit.objects;
    const added = { ...object!.actions[0]!, key: "new", id: null, label: "Swap" };
    const next = { ...edit, objects: [{ ...object!, actions: [...object!.actions, added] }], sitePages: [{ ...edit.sitePages[0]!, memberActions: ["new"] }] };
    expect(appManifest(next).site_pages?.[0]?.own_entries?.actions).toEqual(["swap"]);
  });
});

describe("a request on a public page", () => {
  const request = { label: "Request a locker", asks: ["number"], sets: [{ field: "status", value: "Free" }] };
  const page = { slug: "lockers", title: "Lockers", object_type: "locker", columns: ["status"], own_entries: { member_field: "member", columns: ["number"], request } };
  const taking = { ...manifest, site_pages: [page] };
  const problemWith = (change: Partial<SitePageEdit["request"]>, columns = ["status"]) => {
    const edit = editApp(taking, taking);
    const [first] = edit.sitePages;
    return appProblems({ ...edit, sitePages: [{ ...first!, columns, request: { ...first!.request, ...change } }] }).site.lockers;
  };

  test("is saved as it was, and leaves with its name", () => {
    const edit = editApp(taking, taking);
    expect(appManifest(edit)).toEqual(taking);
    const [first] = edit.sitePages;
    const without = appManifest({ ...edit, sitePages: [{ ...first!, request: { ...first!.request, label: " " } }] });
    expect(without.site_pages?.[0]?.own_entries).toEqual({ member_field: "member", columns: ["number"] });
  });

  test("names what is not finished, and lets a page show visitors nothing", () => {
    expect(problemWith({})).toBeUndefined();
    expect(problemWith({}, [])).toBeUndefined();
    expect(problemWith({ asks: [] })).toBe("The request needs a value for Number");
    expect(problemWith({ asks: ["number", "status"] })).toBe("Choose Status once in the request");
    expect(problemWith({ asks: ["number", "member"] })).toBe("Members cannot fill in Member");
    expect(problemWith({}, ["number"])).toBe("Members cannot fill in Number");
  });
});

describe("app facts", () => {
  test("says what a draft changes and what stays", () => {
    const change = { action: "removed", subject: "object", name: "Locker", parent: null, entry_count: 12 } as const;
    expect(changeText(change)).toBe("Removed object Locker · 12 entries kept");
    expect(changeText({ ...change, subject: "field", name: "Status", parent: "Locker", entry_count: null })).toBe("Removed field Status in Locker");
    expect(changeText({ ...change, action: "changed", subject: "app", entry_count: null })).toBe("Changed app name or icon");
  });

  test("names a change that a newer API adds", () => {
    const change = JSON.parse('{"action":"added","subject":"widget","name":"Remind","parent":null,"entry_count":null}');
    expect(changeText(change)).toBe("Added part Remind");
  });

  test("points at the part that the API refused", () => {
    expect(appErrorText({ "objects.0.fields.2.kind": ["was text before"] })).toBe("Object 1, field 3: was text before.");
    expect(appErrorText({ objects: ["would give the business more than 50 objects"] })).toBe("Would give the business more than 50 objects.");
    expect(appErrorText(undefined)).toBeUndefined();
  });

  test("names the state of an app from the API", () => {
    const app = { archived_at: null, live_version: 1, has_draft: true } as Schemas["AppSummary"];
    expect(appState(app)).toBe("Live · Draft changes");
    expect(appState({ ...app, live_version: null })).toBe("Draft");
    expect(appState({ ...app, archived_at: "2026-12-23T00:00:00Z" })).toBe("Archived");
  });

  test("lists archived apps last", () => {
    const app = { id: "a", slug: "a", name: "A", icon: "item", revision: 1, live_version: 1, has_draft: false, archived_at: null, updated_at: "" } as const;
    const archived = { ...app, id: "b", archived_at: "2026-12-23T00:00:00Z" };
    expect(openFirst([archived, app, { ...app, id: "c" }]).map(({ id }) => id)).toEqual(["a", "c", "b"]);
  });
});
