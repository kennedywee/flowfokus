import type { FormDraft, Schemas } from "@flowfokus/api";
import { formatMoney } from "../../lib/format";

type FieldKind = Schemas["FormFieldKind"];
type ReferenceTarget = Schemas["ReferenceTarget"];
type Asked = Schemas["FormAsked"];

export const FIELD_KIND_LABEL: Record<Exclude<FieldKind, "reference">, string> = {
  text: "Short text",
  long_text: "Long text",
  number: "Number",
  date: "Date",
  choice: "One choice",
  choices: "Several choices",
  checkbox: "Tick box",
};

export const REFERENCE_LABEL: Record<ReferenceTarget, string> = { member: "Member", program: "Program", price: "Price", sale: "Sale" };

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
  highlight: boolean;
  options: string;
  reference_target?: ReferenceTarget;
}

export interface FormEdit {
  name: string;
  body: string;
  asked: Asked;
  onNewMember: boolean;
  programIds: string[];
  fields: FieldDraft[];
}

export function newField(): FieldDraft {
  return { key: crypto.randomUUID(), label: "", kind: "text", required: false, highlight: false, options: "" };
}

export const editFields = (fields: readonly Schemas["FormField"][]): FieldDraft[] =>
  fields.map(({ options, ...field }) => ({ ...field, key: field.id, options: options.join("\n") }));

export function editForm(form: Schemas["Form"] | undefined): FormEdit {
  if (!form) return { name: "", body: "", asked: "once", onNewMember: false, programIds: [], fields: [newField()] };
  return {
    name: form.name,
    body: form.body ?? "",
    asked: form.asked,
    onNewMember: form.on_new_member,
    programIds: form.program_ids,
    fields: editFields(form.fields),
  };
}

export const draftFields = (fields: readonly Schemas["FormFieldInput"][] = []): FieldDraft[] =>
  fields.map(({ options = [], ...field }) => ({
    ...field,
    key: crypto.randomUUID(),
    options: options.join("\n"),
  }));

export function draftForm({ name = "", body, asked = "once", on_new_member = false, fields }: Schemas["FormInput"]): FormEdit {
  return { name, body: body ?? "", asked, onNewMember: on_new_member, programIds: [], fields: draftFields(fields) };
}

export const optionLines = (text: string) => text.split("\n").map((line) => line.trim()).filter(Boolean);

export const fieldsBody = (fields: readonly FieldDraft[]): Schemas["FormFieldInput"][] =>
  fields.map(({ id, label, kind, required, highlight, options, reference_target }) => ({
    ...(id ? { id } : {}),
    label: label.trim(),
    kind,
    required,
    highlight,
    options: hasOptions(kind) ? optionLines(options) : [],
    ...(kind === "reference" && reference_target ? { reference_target } : {}),
  }));

export function formBody(edit: FormEdit): Required<Schemas["FormInput"]> {
  return {
    name: edit.name.trim(),
    body: edit.body.trim() || null,
    asked: edit.asked,
    on_new_member: edit.onNewMember,
    program_ids: edit.asked === "never" ? [] : edit.programIds,
    fields: fieldsBody(edit.fields),
  };
}

export function formEditProblems(edit: FormEdit): Record<string, string> {
  const problems: Record<string, string> = {};
  if (!edit.name.trim()) problems.name = "Enter a name, for example Waiver";
  return { ...problems, ...fieldProblems(edit.fields, "Enter a question") };
}

export function fieldProblems(fields: readonly FieldDraft[], blank: string): Record<string, string> {
  const problems: Record<string, string> = {};
  for (const field of fields) {
    if (!field.label.trim()) problems[field.key] = blank;
    else if (hasOptions(field.kind) && optionLines(field.options).length === 0) problems[field.key] = "Enter at least one option";
  }
  return problems;
}

export function toDraft(values: Schemas["FormValues"]): FormDraft {
  return Object.fromEntries(Object.entries(values).map(([id, value]) => [id, typeof value === "number" ? String(value) : value]));
}

export function formSummary(form: Schemas["Form"], programNames: ReadonlyMap<string, string>): string {
  const questions = `${form.fields.length} ${form.fields.length === 1 ? "question" : "questions"}`;
  const parts = [...(form.on_new_member ? ["New members"] : []), questions].join(" · ");
  if (form.asked === "never") return `${ASKED_LABEL.never} · ${parts}`;
  const [first, ...rest] = form.program_ids.map((id) => programNames.get(id) ?? "Another program");
  const scope = !first ? "Every program" : rest.length ? `${first} and ${rest.length} more` : first;
  return `${ASKED_LABEL[form.asked]} · ${scope} · ${parts}`;
}

const DAY = new Intl.DateTimeFormat("en-MY", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" });

export const formatDay = (day: string) => DAY.format(new Date(`${day}T00:00:00Z`));

export function rosterNote(highlights: readonly Schemas["FormHighlight"][] | undefined): string | null {
  const notes = (highlights ?? []).filter((item) => item.value !== false);
  if (notes.length === 0) return null;
  return notes.map((item) => (item.value === true ? item.label : `${item.label}: ${answerText(item.value, formatDay, item.kind)}`)).join(" · ");
}

export function answerText(value: Schemas["FormValues"][string] | undefined, formatDay: (day: string) => string, kind: FieldKind): string {
  if (value === undefined) return "—";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (Array.isArray(value)) return value.join(", ");
  return kind === "date" && typeof value === "string" ? formatDay(value) : String(value);
}

export const priceOptions = (prices: readonly Schemas["OfferedPrice"][]) =>
  prices.map(({ id, product, variant, label, amount_minor, currency }) => ({
    value: id,
    label: [product, variant === label ? null : variant, label].filter(Boolean).join(" · "),
    detail: formatMoney(amount_minor, currency),
  }));
