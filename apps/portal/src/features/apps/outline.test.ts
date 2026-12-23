import { describe, expect, test } from "bun:test";
import type { Schemas } from "@flowfokus/api";
import { outline } from "./outline";

const field = (id: string, label: string, kind: Schemas["AppField"]["kind"]) => ({ id, label, kind, required: false, options: [] });
const locker: Schemas["AppObject"] = {
  type: "locker",
  name: "Locker",
  fields: [field("number", "Number", "text"), field("status", "Status", "choice"), field("member", "Member", "text"), field("paid", "Paid", "checkbox")],
};

describe("the outline of an app object", () => {
  test("names its fields, rules, actions, and automations", () => {
    const lines = outline({
      ...locker,
      rules: [
        { kind: "unique", field: "number" },
        { kind: "needed_when", field: "member", when: { field: "status", value: "Rented" } },
        { kind: "needed_when", field: "member", when: { field: "paid", value: false } },
      ],
      actions: [{ id: "release", label: "Release", asks: [], sets: [] }],
      automations: [{ id: "a", start: { kind: "added" }, action: "release" }],
    });
    expect(lines).toEqual([
      { part: "objects", label: "Fields", text: "Number, Status, Member, Paid" },
      { part: "rules", label: "Rules", text: "Number is unique, Member is needed if Status is Rented, Member is needed if Paid is No" },
      { part: "actions", label: "Actions", text: "Release" },
      { part: "automations", label: "Automations", text: "Release when an entry is added" },
    ]);
  });

  test("says None for a part the object does not have", () => {
    expect(outline(locker).map(({ text }) => text)).toEqual(["Number, Status, Member, Paid", "None", "None", "None"]);
  });
});
