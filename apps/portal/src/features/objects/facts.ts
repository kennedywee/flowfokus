import type { FormDraft, Schemas } from "@flowfokus/api";
import { answerText, draftFields, editFields, type FieldDraft, fieldProblems, fieldsBody, formatDay, newField, toDraft } from "../forms/facts";

export interface ObjectEdit {
  name: string;
  fields: FieldDraft[];
}

export function editObject(object: Schemas["ObjectDefinition"] | undefined): ObjectEdit {
  if (object) return { name: object.name, fields: editFields(object.fields) };
  return { name: "", fields: [{ ...newField(), label: "Name", required: true }] };
}

export const draftObject = ({ name = "", fields }: Schemas["ObjectDefinitionInput"]): ObjectEdit => ({ name, fields: draftFields(fields) });

export const objectBody = ({ name, fields }: ObjectEdit) => ({ name: name.trim(), fields: fieldsBody(fields) });

export function objectProblems({ name, fields }: ObjectEdit): Record<string, string> {
  const problems = fieldProblems(fields, "Enter a field name");
  if (!name.trim()) problems.name = "Enter a name, for example Coach profile";
  const [first] = fields;
  if (first && !fields.some(({ kind }) => kind === "text")) problems[first.key] ??= "Add a short text field to name each entry";
  return problems;
}

export function entryText(entry: Pick<Schemas["ObjectEntry"], "values" | "references">, { id, kind }: Pick<Schemas["FormField"], "id" | "kind">): string {
  if (kind !== "reference" || entry.values[id] === undefined) return answerText(entry.values[id], formatDay, kind);
  return entry.references[id]?.name ?? "Not available";
}

const MAX_COLUMNS = 4;

export function shownFields(fields: readonly Schemas["FormField"][]): string[] {
  const naming = fields.find(({ kind }) => kind === "text");
  const others = fields.filter((field) => field !== naming && field.kind !== "long_text");
  return [...(naming ? [naming] : []), ...others].slice(0, MAX_COLUMNS).map(({ id }) => id);
}

export const presetValues = (preset: Schemas["ObjectEntry"]["references"]): Schemas["FormValues"] =>
  Object.fromEntries(Object.entries(preset).map(([fieldId, { id }]) => [fieldId, id]));

export function entryDraft(fields: readonly Schemas["FormField"][], values: Schemas["FormValues"]): FormDraft {
  const draft = toDraft(values);
  for (const { id, kind, options } of fields) {
    const value = draft[id];
    if (kind === "choice" && typeof value === "string" && !options.includes(value)) delete draft[id];
    if (kind === "choices" && Array.isArray(value)) draft[id] = value.filter((choice) => options.includes(choice));
  }
  return draft;
}

export const showsEveryProblem = (fields: readonly Schemas["FormField"][], error: { code: string; details?: Record<string, string[]> }) =>
  error.code === "answers_invalid" &&
  error.details !== undefined &&
  Object.keys(error.details).every((id) => fields.some((field) => field.id === id));

export function objectErrorText(details: Record<string, string[]> | undefined): string | undefined {
  const problem = details?.fields?.[0];
  if (!problem) return undefined;
  return /^\d/.test(problem) ? `Field ${problem}.` : `The metaobject ${problem}.`;
}
