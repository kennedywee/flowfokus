import { describe, expect, test } from "bun:test";
import type { Schemas } from "@flowfokus/api";
import { actionsWidth, appManifest, appProblems, askedFields, brokenRuleText, editApp, fitUses, type ObjectEdit } from "./facts";
import { chooseSets, setOptions, shownSets } from "./logic";

const field = { required: false, options: [] };
const status = { field: "status", value: "Rented" };
const locker: Schemas["AppObject"] = {
  type: "locker",
  name: "Locker",
  fields: [
    { ...field, id: "number", label: "Number", kind: "text", required: true },
    { ...field, id: "status", label: "Status", kind: "choice", options: ["Free", "Rented"], required: true },
    { ...field, id: "until", label: "Until", kind: "date" },
  ],
  rules: [
    { kind: "unique", field: "number" },
    { kind: "needed_when", field: "until", when: status },
  ],
  actions: [{ id: "rent", label: "Rent", when: { field: "status", value: "Free" }, asks: ["until"], sets: [status] }],
};
const manifest: Schemas["AppManifest"] = {
  schema_version: 1,
  name: "Lockers",
  icon: "item",
  objects: [locker],
  pages: [{ slug: "all", title: "All", blocks: [{ kind: "metric", title: "All", object_type: "locker" }] }],
  member_panels: [],
};

describe("rules and actions in the editor", () => {
  test("saves them as they were, and keeps the ID of a renamed action", () => {
    const edit = editApp(manifest, manifest);
    expect(appManifest(edit)).toEqual(manifest);
    const [object] = edit.objects;
    const renamed = { ...edit, objects: [{ ...object!, actions: [{ ...object!.actions[0]!, label: "Hire" }] }] };
    expect(appManifest(renamed).objects[0]!.actions).toMatchObject([{ id: "rent", label: "Hire" }]);
  });

  test("names what must be chosen again after a field or an option is gone", () => {
    const edit = editApp(manifest, manifest);
    const [object] = edit.objects;
    const problemsWith = (fields: ObjectEdit["fields"]) => {
      const { rules, actions } = appProblems(fitUses({ ...edit, objects: [{ ...object!, fields }] }));
      return { rules: Object.values(rules), actions: Object.values(actions) };
    };
    expect(problemsWith(object!.fields.filter(({ key }) => key !== "until"))).toEqual({ rules: ["Choose a field"], actions: [] });
    const renamed = object!.fields.map((item) => (item.key === "status" ? { ...item, options: "Free\nTaken" } : item));
    expect(problemsWith(renamed)).toEqual({ rules: ["Choose when it is needed"], actions: ["Choose again what it sets"] });
  });

  test("shows a value that is lost, so that staff can remove it", () => {
    const [object] = editApp(manifest, manifest).objects;
    const fields = object!.fields.map((item) => ({ ...item, required: true }));
    const { value: empty } = setOptions(object!).find(({ label }) => label === "Until: Empty")!;
    expect(shownSets({ fields }, [empty]).filter(({ value }) => value === empty)).toEqual([{ value: empty, label: "Until: Empty (not available)" }]);
    expect(shownSets(object!, [empty])).toEqual(setOptions(object!));
  });

  test("sets one value for each field", () => {
    const [object] = editApp(manifest, manifest).objects;
    const options = setOptions(object!);
    expect(options.map(({ label }) => label)).toEqual(["Status: Free", "Status: Rented", "Until: Today", "Until: Empty"]);
    const [free, rented, today] = options.map(({ value }) => value);
    expect(chooseSets([free!, today!], [free!, today!, rented!])).toEqual([today!, rented!]);
    expect(chooseSets([free!, today!], [today!])).toEqual([today!]);
    const box = { ...object!.fields[0]!, label: "Agreed", kind: "checkbox" as const, required: true };
    expect(setOptions({ fields: [box] }).map(({ label }) => label)).toEqual(["Agreed: Yes"]);
  });
});

describe("running an action", () => {
  const fields = locker.fields.map((item) => ({ ...item, highlight: false }));

  test("needs an answer to all it asks for", () => {
    expect(askedFields(fields, { asks: ["until", "gone"] })).toMatchObject([{ id: "until", required: true }]);
    const boxes = [true, false].map((required) => ({ ...fields[0]!, id: String(required), kind: "checkbox" as const, required }));
    expect(askedFields(boxes, { asks: ["true", "false"] }).map(({ required }) => required)).toEqual([true, false]);
  });

  test("names the rule that stopped it", () => {
    expect(brokenRuleText(fields, { until: ["is needed when Status is Rented"] })).toBe("Until is needed when Status is Rented.");
    expect(brokenRuleText(fields, { fields: ["is wrong"] })).toBeUndefined();
  });

  test("leaves room for the widest row of buttons", () => {
    const entry = (available_actions: string[]) => ({ available_actions }) as Schemas["ObjectEntry"];
    expect(actionsWidth({ actions: locker.actions!, entries: [entry([]), entry(["rent"])] })).toBe("60px");
  });
});
