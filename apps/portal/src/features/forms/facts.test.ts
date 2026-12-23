import { describe, expect, test } from "bun:test";
import { formProblems, toFormValues, type Schemas } from "@flowfokus/api";
import { answerText, editForm, formBody, formEditProblems, formSummary, priceOptions, rosterNote } from "./facts";

const field = (id: string, kind: Schemas["FormFieldKind"], required = false, options: string[] = []) => ({
  id,
  label: id,
  kind,
  required,
  highlight: false,
  options,
});

const waiver: Schemas["Form"] = {
  id: "form",
  version: "v1",
  name: "Waiver",
  body: "Read this.",
  asked: "once",
  on_new_member: false,
  program_ids: ["box"],
  archived_at: null,
  fields: [field("injuries", "long_text"), field("level", "choice", true, ["New", "Regular"])],
};

describe("answers", () => {
  test("turns what was typed into the values the API takes", () => {
    const fields = [field("name", "text"), field("age", "number"), field("days", "choices"), field("agree", "checkbox", true)];
    expect(toFormValues(fields, { name: "  Mei ", age: "0", days: ["Mon"], agree: true })).toEqual({
      values: { name: "Mei", age: 0, days: ["Mon"], agree: true },
      problems: {},
    });
  });

  test("leaves out empty answers and names the required ones", () => {
    const fields = [field("note", "text"), field("name", "text", true), field("days", "choices", true), field("agree", "checkbox", true)];
    expect(toFormValues(fields, { note: " ", name: "  ", days: [], agree: false })).toEqual({
      values: {},
      problems: { name: "is required", days: "is required", agree: "must be ticked" },
    });
  });

  test("rejects a number that is not one", () => {
    expect(toFormValues([field("age", "number")], { age: "ten" })).toEqual({ values: {}, problems: { age: "is not a number" } });
  });

  test("shows the first problem the API gives for each question", () => {
    expect(formProblems({ age: ["is too small", "is odd"], name: [] })).toEqual({ age: "is too small" });
    expect(formProblems(undefined)).toEqual({});
  });

  test("reads each kind of answer back as text", () => {
    const day = (value: string) => `day ${value}`;
    expect(answerText(undefined, day, "text")).toBe("—");
    expect(answerText(false, day, "checkbox")).toBe("No");
    expect(answerText(["Mon", "Tue"], day, "choices")).toBe("Mon, Tue");
    expect(answerText("2026-01-02", day, "date")).toBe("day 2026-01-02");
    expect(answerText("2026-01-02", day, "text")).toBe("2026-01-02");
    expect(answerText(0, day, "number")).toBe("0");
  });
});

describe("the form editor", () => {
  test("saves an unchanged form as it was", () => {
    const { id: _id, version: _version, archived_at: _archived, ...body } = waiver;
    expect(formBody(editForm(waiver))).toEqual(body);
  });

  test("drops programs from a staff form and options from a plain question", () => {
    const edit = editForm(waiver);
    const [injuries, level] = edit.fields;
    if (!injuries || !level) throw new Error("The form has two questions");
    const body = formBody({ ...edit, body: " ", asked: "never", fields: [injuries, { ...level, kind: "text" }] });
    expect(body).toMatchObject({ body: null, program_ids: [], fields: [{ options: [] }, { options: [] }] });
  });

  test("names each question that is not finished", () => {
    const edit = editForm(waiver);
    const [injuries, level] = edit.fields;
    if (!injuries || !level) throw new Error("The form has two questions");
    expect(formEditProblems(edit)).toEqual({});
    expect(
      formEditProblems({ ...edit, name: " ", fields: [{ ...injuries, label: "" }, { ...level, options: "\n " }] }),
    ).toEqual({ name: "Enter a name, for example Waiver", injuries: "Enter a question", level: "Enter at least one option" });
  });
});

test("a form's summary says when it is asked and for what", () => {
  const names = new Map([["box", "Boxing"]]);
  expect(formSummary(waiver, names)).toBe("Once per member · Boxing · 2 questions");
  expect(formSummary({ ...waiver, program_ids: ["box", "gone"] }, names)).toBe("Once per member · Boxing and 1 more · 2 questions");
  expect(formSummary({ ...waiver, asked: "every_booking", program_ids: [] }, names)).toBe("Every online booking · Every program · 2 questions");
  expect(formSummary({ ...waiver, on_new_member: true }, names)).toBe("Once per member · Boxing · New members · 2 questions");
  expect(formSummary({ ...waiver, asked: "never", program_ids: [], fields: waiver.fields.slice(0, 1) }, names)).toBe("Staff only · 1 question");
});

test("the roster names a ticked box and gives other answers with their question", () => {
  const item = { field_id: "a", form_name: "Intake" };
  expect(rosterNote(undefined)).toBeNull();
  expect(rosterNote([{ ...item, label: "Asthma", kind: "checkbox", value: false }])).toBeNull();
  expect(
    rosterNote([
      { ...item, label: "Asthma", kind: "checkbox", value: true },
      { ...item, label: "Injuries", kind: "text", value: "Knee" },
    ]),
  ).toBe("Asthma · Injuries: Knee");
});

test("a price is named by its product, variant, and label", () => {
  const price = { id: "p", product: "Open Day", variant: null, label: "Visitor", amount_minor: 1500, currency: "MYR", duration_days: null };
  expect(priceOptions([price])[0]).toMatchObject({ value: "p", label: "Open Day · Visitor" });
  expect(priceOptions([{ ...price, variant: "Adult" }])[0]?.label).toBe("Open Day · Adult · Visitor");
  expect(priceOptions([{ ...price, variant: "Visitor" }])[0]?.label).toBe("Open Day · Visitor");
});
