import { describe, expect, test } from "bun:test";
import type { Schemas } from "@flowfokus/api";
import { codeUses, startCode } from "./code";
import { appManifest, appProblems, changeText, editApp, fitUses } from "./facts";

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
    expect(codeUses(manifest)).toEqual([{ id: "rent", action: "Rent", reads: "The entry, Until, Prices", sets: "Price" }]);
    expect(changeText({ action: "changed", subject: "code", name: "code", parent: null, entry_count: null })).toBe("Changed code");
  });

  test("starts with a module that has every action", async () => {
    const source = startCode(editApp(manifest, manifest));
    const { default: app } = (await import(`data:text/javascript;base64,${btoa(source)}`)) as { default: { rent: (input: object) => unknown } };
    expect(app.rent({})).toEqual({ set: { price: null } });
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
    expect(appProblems({ ...edit, code: " " }).code).toEqual({ code: "Enter the code that the actions run" });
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
