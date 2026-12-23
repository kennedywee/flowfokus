import { describe, expect, test } from "bun:test";
import { newField } from "../forms/facts";
import { editObject, entryDraft, objectBody, objectErrorText, objectProblems, shownFields, showsEveryProblem } from "./facts";

describe("metaobjects", () => {
  test("a new object starts with a required name for its entries", () => {
    const edit = { ...editObject(undefined), name: " Coach profile " };
    expect(objectProblems(edit)).toEqual({});
    expect(objectBody(edit)).toEqual({
      name: "Coach profile",
      fields: [{ label: "Name", kind: "text", required: true, highlight: false, options: [] }],
    });
  });

  test("leaves out choices that the object no longer offers", () => {
    const field = { label: "Style", required: false, highlight: false, options: ["Muay Thai"] };
    const fields = [
      { ...field, id: "one", kind: "choice" as const },
      { ...field, id: "many", kind: "choices" as const },
    ];
    expect(entryDraft(fields, { one: "Boxing", many: ["Boxing", "Muay Thai"] })).toEqual({ many: ["Muay Thai"] });
    expect(showsEveryProblem(fields, { code: "answers_invalid", details: { one: ["is required"] } })).toBe(true);
    expect(showsEveryProblem(fields, { code: "answers_invalid", details: { added: ["is required"] } })).toBe(false);
  });

  test("lists the name first, then short facts", () => {
    const field = (id: string, kind: "text" | "long_text" | "date") => ({ id, kind, label: id, required: false, highlight: false, options: [] });
    const fields = [field("since", "date"), field("notes", "long_text"), field("name", "text"), field("a", "text"), field("b", "text"), field("c", "text")];
    expect(shownFields(fields)).toEqual(["name", "since", "a", "b"]);
  });

  test("says which field was refused", () => {
    expect(objectErrorText({ fields: ["2 needs options"] })).toBe("Field 2 needs options.");
    expect(objectErrorText({ fields: ["needs a short text field"] })).toBe("The metaobject needs a short text field.");
    expect(objectErrorText({ name: ["is too long"] })).toBeUndefined();
  });

  test("names what is missing", () => {
    const age = { ...newField(), label: "Age", kind: "number" as const };
    expect(objectProblems({ name: " ", fields: [age] })).toEqual({
      name: "Enter a name, for example Coach profile",
      [age.key]: "Add a short text field to name each entry",
    });
  });
});
