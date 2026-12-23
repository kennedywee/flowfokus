import { describe, expect, test } from "bun:test";
import type { Schemas } from "@flowfokus/api";
import { ADD_ENTRY, automaticActions, changeAutomation, dayOptions, fillOptions, isDated, newAutomation, runOptions, startOptions } from "./automations";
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
    expect(startOptions(object).map(({ label }) => label)).toEqual([
      "Until",
      "An entry is added",
      "An entry is changed",
      "A booking is made",
      "A booking is cancelled",
      "A sale is paid",
    ]);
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

describe("automations that a booking or a sale starts", () => {
  const ID = "00000000-0000-4000-8000-000000000001";
  const events: Schemas["AppManifest"] = {
    ...manifest,
    objects: [
      {
        type: "intake",
        name: "Intake",
        fields: [
          { ...field, id: "name", label: "Name", kind: "text", required: true },
          { ...field, id: "status", label: "Status", kind: "choice", required: true, options: ["New", "Done"] },
          { ...field, id: "member", label: "Member", kind: "reference", reference_target: "member" },
          { ...field, id: "sale", label: "Sale", kind: "reference", reference_target: "sale" },
          { ...field, id: "day", label: "Day", kind: "date" },
          { ...field, id: "visits", label: "Visits", kind: "number" },
        ],
        actions: [{ id: "finish", label: "Finish", asks: [], sets: [{ field: "status", value: "Done" }] }],
        automations: [
          {
            id: "intake",
            start: { kind: "booking.confirmed", programs: [ID], first: true },
            adds: [
              { field: "name", from: "member_name" },
              { field: "status", value: "New" },
              { field: "member", from: "member" },
              { field: "day", value: "today" },
              { field: "visits", value: 1 },
            ],
          },
          { id: "walk", start: { kind: "sale.paid", products: [ID] }, adds: [{ field: "name", value: "Walk" }, { field: "status", value: "New" }] },
          { id: "finish", start: { kind: "booking.cancelled" }, action: "finish", match: "member" },
        ],
      },
    ],
    pages: [],
  };
  const edit = editApp(events, events);
  const object = edit.objects[0]!;
  const problemOf = (automation: (typeof object.automations)[number]) =>
    appProblems({ ...edit, objects: [{ ...object, automations: [automation] }] }).automations[automation.key];

  test("saves them as they were", () => {
    expect(appManifest(edit)).toEqual(events);
    expect(appProblems(edit).automations).toEqual({});
  });

  test("offers to add an entry only for a booking or a sale, and fills in what it knows", () => {
    expect(runOptions(object, "added").map(({ label }) => label)).toEqual(["Finish"]);
    expect(runOptions(object, "sale.paid").map(({ label }) => label)).toEqual(["Finish", "Add an entry"]);
    const booked = changeAutomation(object, newAutomation(object), { start: "booking.confirmed" });
    expect(booked.match).toBe("member");
    const adding = changeAutomation(object, booked, { action: ADD_ENTRY });
    expect(adding.adds).toMatchObject({ name: "from/member_name", status: "empty", member: "from/member", sale: "empty", day: "from/session_date" });
    expect(problemOf(adding)).toBe("Choose a value for Status");
    const paid = changeAutomation(object, { ...adding, picks: [ID], adds: { ...adding.adds, status: 'value/"New"' } }, { start: "sale.paid" });
    expect(paid).toMatchObject({ picks: [], adds: { status: 'value/"New"', sale: "from/sale", day: "empty" } });
    expect(problemOf(paid)).toBeUndefined();
    expect(changeAutomation(object, paid, { start: "added" }).action).not.toBe(ADD_ENTRY);
  });

  test("offers the facts of the start, and needs a real number", () => {
    const labels = (index: number, start: string) => fillOptions(object.fields[index]!, start).map(({ label }) => label);
    expect(labels(0, "booking.confirmed")).toEqual(["Member name", "Program name", "Text"]);
    expect(labels(0, "sale.paid")).toEqual(["Member name", "Text"]);
    expect(labels(1, "sale.paid")).toEqual(["New", "Done"]);
    expect(labels(3, "booking.confirmed")).toEqual(["Empty"]);
    const [first] = object.automations;
    expect(problemOf({ ...first!, adds: { ...first!.adds, visits: "typed/many" } })).toBe("Choose a value for Visits");
  });

  test("needs a field to find the entries", () => {
    const fields = object.fields.filter(({ reference_target }) => !reference_target);
    const last = object.automations[2]!;
    expect(appProblems({ ...edit, objects: [{ ...object, fields, automations: [last] }] }).automations[last.key]).toBe(
      "Add a Member or Program field to find the entries",
    );
  });
});
