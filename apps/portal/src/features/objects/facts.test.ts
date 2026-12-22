import { describe, expect, test } from "bun:test";
import { newField } from "../forms/facts";
import { editObject, objectBody, objectProblems } from "./facts";

describe("custom objects", () => {
  test("a new object starts with a required name for its entries", () => {
    const edit = { ...editObject(undefined), name: " Coach profile " };
    expect(objectProblems(edit)).toEqual({});
    expect(objectBody(edit)).toEqual({
      name: "Coach profile",
      fields: [{ label: "Name", kind: "text", required: true, highlight: false, options: [] }],
    });
  });

  test("names what is missing", () => {
    const age = { ...newField(), label: "Age", kind: "number" as const };
    expect(objectProblems({ name: " ", fields: [age] })).toEqual({
      name: "Enter a name, for example Coach profile",
      [age.key]: "Add a short text field to name each entry",
    });
  });
});
