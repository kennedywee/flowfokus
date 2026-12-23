import { describe, expect, test } from "bun:test";
import type { Schemas } from "@flowfokus/api";
import { automaticActions, dayOptions, isDated, newAutomation, startOptions } from "./automations";
import { appManifest, appProblems, editApp } from "./facts";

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
      ],
      actions: [
        { id: "extend", label: "Extend", asks: ["until"], sets: [] },
        { id: "sell", label: "Sell", asks: [], sets: [], sale: { member: "number", price: "number", sale: "number" } },
        { id: "promote", label: "Promote", asks: [], sets: [], updates: [{ record: "number", field: "level", from: "until" }] },
        { id: "release", label: "Release", asks: [], sets: [{ field: "until", value: null }] },
      ],
      automations: [
        { id: "release", start: { kind: "date", field: "until", days: 10 }, action: "release" },
        { id: "tidy", start: { kind: "added" }, action: "release" },
      ],
    },
  ],
  pages: [{ slug: "all", title: "All", blocks: [{ kind: "metric", title: "All", object_type: "locker" }] }],
  member_panels: [],
};
const open = () => {
  const edit = editApp(manifest, manifest);
  return { edit, object: edit.objects[0]! };
};

describe("automations in the editor", () => {
  test("saves them as they were, and gives a new one its own ID", () => {
    const { edit, object } = open();
    expect(appManifest(edit)).toEqual(manifest);
    const added = { ...object, automations: [...object.automations, { ...newAutomation(object), start: "changed" }] };
    expect(appManifest({ ...edit, objects: [added] }).objects[0]!.automations![2]).toEqual({
      id: "release-2",
      start: { kind: "changed" },
      action: "release",
    });
  });

  test("offers dates, saves, and the actions that need no answer", () => {
    const { object } = open();
    expect(startOptions(object).map(({ label }) => label)).toEqual(["Until", "An entry is added", "An entry is changed"]);
    expect(automaticActions(object).map(({ label }) => label)).toEqual(["Release"]);
    expect(dayOptions("10").map(({ label }) => label)).toContain("10 days after");
    expect(dayOptions("0").filter(({ value }) => ["-1", "0", "1"].includes(value)).map(({ label }) => label)).toEqual([
      "1 day before",
      "On the day",
      "1 day after",
    ]);
  });

  test("asks for a day only while the date field exists, and names a field with no name", () => {
    const { object } = open();
    const [first] = object.automations;
    expect(isDated(object, first!)).toBe(true);
    expect(isDated({ fields: object.fields.slice(0, 1) }, first!)).toBe(false);
    expect(isDated(object, { start: "added" })).toBe(false);
    const unnamed = object.fields.map((item) => ({ ...item, label: "" }));
    expect(startOptions({ fields: unnamed })[0]!.label).toBe("Field 2");
  });

  test("names what must be chosen again", () => {
    const { edit, object } = open();
    const problemsWith = (change: Partial<typeof object>) =>
      Object.values(appProblems({ ...edit, objects: [{ ...object, ...change }] }).automations);
    expect(problemsWith({})).toEqual([]);
    expect(problemsWith({ fields: object.fields.slice(0, 1) })).toEqual(["Choose when it runs"]);
    expect(problemsWith({ actions: object.actions.slice(0, 1) })).toEqual([
      "Choose an action that can run on its own",
      "Choose an action that can run on its own",
    ]);
    const [first] = object.automations;
    expect(problemsWith({ automations: [first!, { ...first!, key: "copy" }] })).toEqual(["Another automation does the same"]);
  });
});
