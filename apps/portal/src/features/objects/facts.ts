import type { Schemas } from "@flowfokus/api";
import { editFields, type FieldDraft, fieldProblems, fieldsBody, newField } from "../forms/facts";

export interface ObjectEdit {
  name: string;
  fields: FieldDraft[];
}

export function editObject(object: Schemas["ObjectDefinition"] | undefined): ObjectEdit {
  if (object) return { name: object.name, fields: editFields(object.fields) };
  return { name: "", fields: [{ ...newField(), label: "Name", required: true }] };
}

export const objectBody = ({ name, fields }: ObjectEdit) => ({ name: name.trim(), fields: fieldsBody(fields) });

export function objectProblems({ name, fields }: ObjectEdit): Record<string, string> {
  const problems = fieldProblems(fields, "Enter a field name");
  if (!name.trim()) problems.name = "Enter a name, for example Coach profile";
  const [first] = fields;
  if (first && !fields.some(({ kind }) => kind === "text")) problems[first.key] ??= "Add a short text field to name each entry";
  return problems;
}
