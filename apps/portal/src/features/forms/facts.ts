import type { Schemas } from "@flowfokus/api";

type FieldKind = Schemas["FormFieldKind"];
type Asked = Schemas["FormAsked"];

export const FIELD_KIND_LABEL: Record<FieldKind, string> = {
  text: "Short text",
  long_text: "Long text",
  number: "Number",
  date: "Date",
  choice: "One choice",
  choices: "Several choices",
  checkbox: "Tick box",
};

export const ASKED_LABEL: Record<Asked, string> = {
  never: "Staff only",
  once: "Once per member",
  every_booking: "Every online booking",
};

export const hasOptions = (kind: FieldKind) => kind === "choice" || kind === "choices";

export interface FieldDraft {
  key: string;
  id?: string;
  label: string;
  kind: FieldKind;
  required: boolean;
  options: string;
}

export interface FormEdit {
  name: string;
  body: string;
  asked: Asked;
  programIds: string[];
  fields: FieldDraft[];
}

export function newField(): FieldDraft {
  return { key: crypto.randomUUID(), label: "", kind: "text", required: false, options: "" };
}

export function editForm(form: Schemas["Form"] | undefined): FormEdit {
  if (!form) return { name: "", body: "", asked: "once", programIds: [], fields: [newField()] };
  return {
    name: form.name,
    body: form.body ?? "",
    asked: form.asked,
    programIds: form.program_ids,
    fields: form.fields.map(({ options, ...field }) => ({ ...field, key: field.id, options: options.join("\n") })),
  };
}

const optionLines = (text: string) => text.split("\n").map((line) => line.trim()).filter(Boolean);

export function formBody(edit: FormEdit): Required<Schemas["FormInput"]> {
  return {
    name: edit.name.trim(),
    body: edit.body.trim() || null,
    asked: edit.asked,
    program_ids: edit.asked === "never" ? [] : edit.programIds,
    fields: edit.fields.map(({ id, label, kind, required, options }) => ({
      ...(id ? { id } : {}),
      label: label.trim(),
      kind,
      required,
      options: hasOptions(kind) ? optionLines(options) : [],
    })),
  };
}

export function formEditProblems(edit: FormEdit): Record<string, string> {
  const problems: Record<string, string> = {};
  if (!edit.name.trim()) problems.name = "Enter a name, for example Waiver";
  for (const field of edit.fields) {
    if (!field.label.trim()) problems[field.key] = "Enter a question";
    else if (hasOptions(field.kind) && optionLines(field.options).length === 0) problems[field.key] = "Enter at least one option";
  }
  return problems;
}

export function formSummary(form: Schemas["Form"], programNames: ReadonlyMap<string, string>): string {
  const questions = `${form.fields.length} ${form.fields.length === 1 ? "question" : "questions"}`;
  if (form.asked === "never") return `${ASKED_LABEL.never} · ${questions}`;
  const [first, ...rest] = form.program_ids.map((id) => programNames.get(id) ?? "Another program");
  const scope = !first ? "Every program" : rest.length ? `${first} and ${rest.length} more` : first;
  return `${ASKED_LABEL[form.asked]} · ${scope} · ${questions}`;
}

export function answerText(value: Schemas["FormValues"][string] | undefined, formatDay: (day: string) => string, kind: FieldKind): string {
  if (value === undefined) return "—";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (Array.isArray(value)) return value.join(", ");
  return kind === "date" && typeof value === "string" ? formatDay(value) : String(value);
}
