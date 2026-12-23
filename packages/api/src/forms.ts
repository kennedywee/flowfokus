import type { components } from "./schema.d.ts";

type FormField = components["schemas"]["FormField"];
type FormValues = components["schemas"]["FormValues"];

export type FormDraft = Record<string, string | boolean | string[]>;

export function toFormValues(
  fields: readonly FormField[],
  draft: FormDraft,
): { values: FormValues; problems: Record<string, string> } {
  const values: FormValues = {};
  const problems: Record<string, string> = {};
  for (const { id, kind, required } of fields) {
    const answer = draft[id];
    const text = typeof answer === "string" ? answer.trim() : "";
    const empty = Array.isArray(answer) ? answer.length === 0 : typeof answer === "boolean" ? !answer : text === "";
    if (empty && required) {
      problems[id] = kind === "checkbox" ? "must be ticked" : "is required";
    } else if (typeof answer === "boolean" || (Array.isArray(answer) && !empty)) {
      values[id] = answer;
    } else if (!empty && kind === "number") {
      const number = Number(text);
      if (Number.isFinite(number)) values[id] = number;
      else problems[id] = "is not a number";
    } else if (!empty) {
      values[id] = text;
    }
  }
  return { values, problems };
}

export function formProblems(details: Record<string, string[]> | undefined): Record<string, string> {
  return Object.fromEntries(Object.entries(details ?? {}).flatMap(([id, [first]]) => (first ? [[id, first]] : [])));
}
