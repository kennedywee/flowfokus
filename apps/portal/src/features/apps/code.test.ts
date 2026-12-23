import { describe, expect, test } from "bun:test";
import { changeText, type Schemas } from "@flowfokus/api";
import { addStarterCode, codeUses, startCode } from "./code";
import { appManifest, appProblems, editApp, fitUses, newBlock } from "./facts";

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
        { ...field, id: "until", label: "Until", kind: "date" },
        { ...field, id: "price", label: "Price", kind: "reference", reference_target: "price" },
      ],
      actions: [{ id: "rent", label: "Rent", asks: ["until"], sets: [], code: { reads: ["prices"], sets: ["price"] } }],
    },
  ],
  pages: [{ slug: "all", title: "All", blocks: [{ kind: "metric", title: "All", object_type: "locker" }] }],
  member_panels: [],
  code: "export default { rent: () => ({ set: {} }) };\n",
};

describe("code in the editor", () => {
  test("is kept as it was", () => {
    expect(appManifest(editApp(manifest, manifest))).toEqual(manifest);
  });

  test("says in words what each action reads and sets", () => {
    expect(codeUses(manifest)).toEqual([{ id: "rent", name: "Rent", reads: "The entry, Until, Prices", sets: "Price" }]);
    expect(changeText({ action: "changed", subject: "code", name: "code", parent: null, entry_count: null })).toBe("Changed code");
  });

  test("starts with a module that has every action", async () => {
    const source = startCode(editApp(manifest, manifest));
    const { default: app } = (await import(`data:text/javascript;base64,${btoa(source)}`)) as { default: { rent: (input: object) => unknown } };
    expect(app.rent({})).toEqual({ set: { price: null } });
  });

  test("draws a screen from the start, and names its function after the title", async () => {
    const block = { ...newBlock(editApp(manifest, null).objects[0]), kind: "screen" as const, title: "Rent" };
    const edit = editApp(manifest, manifest);
    const drawn = { ...edit, pages: [{ ...edit.pages[0]!, blocks: [block] }] };
    const saved = appManifest(drawn);
    expect(saved.pages[0]!.blocks).toEqual([{ kind: "screen", title: "Rent", object_type: "locker", draw: "rent-2" }]);
    expect(appManifest(editApp(saved, saved))).toEqual(saved);
    expect(codeUses(saved)[1]).toEqual({ id: "rent-2", name: "Rent", reads: "Locker (Number, Until, Price)", sets: null });
    const { default: app } = (await import(`data:text/javascript;base64,${btoa(startCode(drawn))}`)) as { default: Record<string, (input: object) => unknown> };
    const entries = [{ id: "1", name: "A1", values: {}, names: {}, actions: [] }];
    expect(app["rent-2"]!({ entries })).toEqual([{ kind: "grid", columns: 4, items: [{ title: "A1", entry: "1" }] }]);
  });

  test("frees the function name of a block that is no longer a screen", () => {
    const edit = editApp(manifest, manifest);
    const block = edit.pages[0]!.blocks[0]!;
    const blocks = [{ ...block, draw: "floor" }, { ...block, kind: "screen" as const, title: "Floor", draw: null }];
    expect(appManifest({ ...edit, pages: [{ ...edit.pages[0]!, blocks }] }).pages[0]!.blocks[1]).toMatchObject({ draw: "floor" });
  });

  test("keeps the function names of the starter code when a title or a label changes", () => {
    const edit = editApp(manifest, null);
    const [object] = edit.objects;
    const [page] = edit.pages;
    const unsaved = {
      ...edit,
      objects: [{ ...object!, actions: object!.actions.map((action) => ({ ...action, id: null })) }],
      pages: [{ ...page!, blocks: [{ ...page!.blocks[0]!, kind: "screen" as const, title: "Floor" }] }],
    };
    const started = { ...unsaved, ...addStarterCode(unsaved) };
    const renamed = appManifest({
      ...started,
      objects: started.objects.map((item) => ({ ...item, actions: item.actions.map((action) => ({ ...action, label: "Hire" })) })),
      pages: started.pages.map((item) => ({ ...item, blocks: item.blocks.map((block) => ({ ...block, title: "Map" })) })),
    });
    expect(renamed.objects[0]!.actions![0]).toMatchObject({ id: "rent", label: "Hire" });
    expect(renamed.pages[0]!.blocks[0]).toMatchObject({ title: "Map", draw: "floor" });
    expect(renamed.code).toContain('"floor"(');
    expect(renamed.code).toContain('"rent"(');
  });

  test("keeps fields and actions with the same name apart", async () => {
    const [locker] = manifest.objects;
    const [rent] = locker!.actions!;
    const code = { reads: [], sets: ["price", "other"] };
    const twins = { ...locker!, fields: [...locker!.fields, { ...field, id: "other", label: "Price", kind: "text" as const }], actions: [{ ...rent!, code }] };
    const edit = editApp({ ...manifest, objects: [twins, { ...twins, type: "box" }] }, null);
    const unsaved = { ...edit, objects: edit.objects.map((object) => ({ ...object, actions: object.actions.map((action) => ({ ...action, id: null })) })) };
    expect(appManifest(unsaved).objects.map(({ actions }) => actions![0]!.id)).toEqual(["rent", "rent-2"]);
    const { default: app } = (await import(`data:text/javascript;base64,${btoa(startCode(unsaved))}`)) as { default: { rent: (input: object) => unknown } };
    expect(app.rent({})).toEqual({ set: { price: null, other: null } });
  });

  test("needs code for the actions, and actions for the code", () => {
    const edit = editApp(manifest, manifest);
    expect(appProblems(edit).code).toEqual({});
    expect(appProblems({ ...edit, code: " " }).code).toEqual({ code: "Enter the code that the app runs" });
    const [object] = edit.objects;
    const without = fitUses({ ...edit, objects: [{ ...object!, fields: object!.fields.filter(({ key }) => key !== "price") }] });
    expect(without.objects[0]!.actions[0]!.codeSets).toEqual([]);
    expect(appProblems(without).code.code).toContain("remove the code");
  });

  test("never lets staff and code set the same field", () => {
    const edit = editApp(manifest, manifest);
    const [object] = edit.objects;
    const [rent] = object!.actions;
    const both = { ...edit, objects: [{ ...object!, actions: [{ ...rent!, asks: ["price"] }] }] };
    expect(Object.values(appProblems(both).actions)).toEqual(["Only the code can set Price"]);
  });
});
