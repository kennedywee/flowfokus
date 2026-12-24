import type { Schemas } from "@flowfokus/api";
import { type FieldDraft, optionLines } from "../forms/facts";
import type { ObjectEdit } from "./facts";

type Start = Schemas["AppStart"];
type Fill = Schemas["AppFill"];
type Fact = Schemas["AppFactFill"]["from"];
type Actions = Pick<ObjectEdit, "actions">;
type Fields = Pick<ObjectEdit, "fields">;
type Option = { value: string; label: string };

export interface AutomationEdit {
  key: string;
  id: string | null;
  start: string;
  days: string;
  first: boolean;
  picks: string[];
  action: string;
  match: string;
  adds: Record<string, string>;
}

export interface Picks {
  programs: Option[];
  products: Option[];
}

export const ADD_ENTRY = "add-entry";
const EMPTY = "empty";
export const TYPED = "typed/";

const SAVES = { added: "An entry is added", changed: "An entry is changed" } as const;
const EVENTS = { "booking.confirmed": "A booking is made", "booking.cancelled": "A booking is cancelled", "sale.paid": "A sale is paid" } as const;
const isSave = (start: string): start is keyof typeof SAVES => start in SAVES;
export const isEvent = (start: string): start is keyof typeof EVENTS => start in EVENTS;
const DAYS = [-30, -14, -7, -3, -1, 0, 1, 3, 7, 14, 30, 90, 180, 365];
const dateKey = (field: string) => `date/${field}`;

const FACT_LABEL: Record<Fact, string> = {
  member: "The member",
  program: "The program",
  sale: "The sale",
  member_name: "Member name",
  program_name: "Program name",
  session_date: "Session date",
};
const BOOKING_FACTS: Fact[] = ["member", "program", "member_name", "program_name", "session_date"];
const SALE_FACTS: Fact[] = ["member", "sale", "member_name"];
const MEMBER_FACTS: Fact[] = ["member", "member_name"];

function factsOf(start: string): Fact[] {
  if (start === "sale.paid") return SALE_FACTS;
  return start.startsWith("member") ? MEMBER_FACTS : BOOKING_FACTS;
}

const labelOf = ({ label }: FieldDraft, index: number) => label.trim() || `Field ${index + 1}`;

export const startOptions = ({ fields }: Fields): Option[] => [
  ...fields.flatMap((field, index) => (field.kind === "date" ? { value: dateKey(field.key), label: labelOf(field, index) } : [])),
  ...Object.entries({ ...SAVES, ...EVENTS }).map(([value, label]) => ({ value, label })),
];

export const pickKind = (start: string): keyof Picks | null => (start === "sale.paid" ? "products" : isEvent(start) ? "programs" : null);

export function pickOptions(known: readonly Option[], chosen: readonly string[], unknown: string): Option[] {
  const ids = new Set(known.map(({ value }) => value));
  return [...known, ...chosen.filter((id) => !ids.has(id)).map((value) => ({ value, label: unknown }))];
}

export const matchOptions = ({ fields }: Fields, start: string): Option[] => {
  const other = start === "sale.paid" ? "sale" : "program";
  return fields.flatMap((field, index) =>
    field.reference_target === "member" || field.reference_target === other ? { value: field.key, label: labelOf(field, index) } : [],
  );
};

const factFits = ({ kind, reference_target }: FieldDraft, fact: Fact) => {
  if (fact === "member" || fact === "program" || fact === "sale") return reference_target === fact;
  return fact === "session_date" ? kind === "date" : kind === "text" || kind === "long_text";
};

export function fillOptions(field: FieldDraft, start: string): Option[] {
  const { kind, required } = field;
  const facts = factsOf(start).filter((fact) => factFits(field, fact));
  const fixed: [string | boolean, string][] = [];
  if (kind === "choice") fixed.push(...optionLines(field.options).map((option): [string, string] => [option, option]));
  if (kind === "checkbox") fixed.push([true, "Yes"]);
  if (kind === "checkbox" && !required) fixed.push([false, "No"]);
  if (kind === "date") fixed.push(["today", "Today"]);
  return [
    ...facts.map((fact) => ({ value: `from/${fact}`, label: FACT_LABEL[fact] })),
    ...fixed.map(([value, label]) => ({ value: `value/${JSON.stringify(value)}`, label })),
    ...(kind === "text" || kind === "long_text" ? [{ value: TYPED, label: "Text" }] : []),
    ...(kind === "number" ? [{ value: TYPED, label: "Number" }] : []),
    ...(required ? [] : [{ value: EMPTY, label: "Empty" }]),
  ];
}

export const fillChoice = (fill: string | undefined) => (fill?.startsWith(TYPED) ? TYPED : (fill ?? EMPTY));

export function fillFits(field: FieldDraft, start: string, fill: string | undefined): boolean {
  if (!fillOptions(field, start).some(({ value }) => value === fillChoice(fill))) return false;
  if (!fill?.startsWith(TYPED)) return true;
  const typed = fill.slice(TYPED.length).trim();
  return typed !== "" && (field.kind !== "number" || Number.isFinite(Number(typed)));
}

export const firstFills = ({ fields }: Fields, start: string) =>
  Object.fromEntries(fields.map((field) => [field.key, fillOptions(field, start).find(({ value }) => value.startsWith("from/"))?.value ?? EMPTY]));

export function readFill(field: FieldDraft, fill: string | undefined): Fill[] {
  if (fill === undefined || fill === EMPTY) return [];
  if (fill.startsWith("from/")) return [{ field: field.key, from: fill.slice("from/".length) as Fact }];
  if (fill.startsWith("value/")) return [{ field: field.key, value: JSON.parse(fill.slice("value/".length)) as string | boolean }];
  const typed = fill.slice(TYPED.length).trim();
  return [{ field: field.key, value: field.kind === "number" ? Number(typed) : typed }];
}

export const writeFill = (fields: readonly FieldDraft[], fill: Fill): [string, string] => {
  if ("from" in fill) return [fill.field, `from/${fill.from}`];
  const kind = fields.find(({ key }) => key === fill.field)?.kind;
  const isTyped = kind === "text" || kind === "long_text" || kind === "number";
  return [fill.field, isTyped ? `${TYPED}${fill.value}` : `value/${JSON.stringify(fill.value)}`];
};

export function changeAutomation(object: Fields & Actions, before: AutomationEdit, change: Partial<AutomationEdit>): AutomationEdit {
  const next = { ...before, ...change };
  if (pickKind(next.start) !== pickKind(before.start)) next.picks = [];
  if (!isEvent(next.start)) return next.action === ADD_ENTRY ? { ...next, action: automaticActions(object)[0]?.value ?? "" } : next;
  if (next.action === ADD_ENTRY) {
    const isNew = before.action !== ADD_ENTRY || pickKind(next.start) !== pickKind(before.start);
    return isNew ? { ...next, adds: { ...firstFills(object, next.start), ...keptFills(object, next) } } : next;
  }
  const matches = matchOptions(object, next.start);
  return matches.some(({ value }) => value === next.match) ? next : { ...next, match: matches[0]?.value ?? "" };
}

const keptFills = ({ fields }: Fields, { adds, start }: AutomationEdit) =>
  Object.fromEntries(
    fields.flatMap((field) => {
      const fill = adds[field.key];
      return fill !== undefined && fill !== EMPTY && fillFits(field, start, fill) ? [[field.key, fill]] : [];
    }),
  );

export const isDated = (object: Fields, { start }: Pick<AutomationEdit, "start">) =>
  !isSave(start) && !isEvent(start) && startOptions(object).some(({ value }) => value === start);

export function dayText(days: number): string {
  if (days === 0) return "On the day";
  const count = Math.abs(days);
  return `${count} ${count === 1 ? "day" : "days"} ${days > 0 ? "after" : "before"}`;
}

export const dayOptions = (chosen: string): { value: string; label: string }[] =>
  [...new Set([...DAYS, Number(chosen)])].sort((a, b) => a - b).map((days) => ({ value: String(days), label: dayText(days) }));

export const automaticActions = ({ actions }: Actions): { value: string; label: string }[] =>
  actions
    .filter(({ asks, codeSets, updates = [], sale, label }) => asks.length + codeSets.length + updates.length === 0 && !sale && label.trim())
    .map(({ key, label }) => ({ value: key, label }));

export const runOptions = (object: Actions, start: string): Option[] => [
  ...automaticActions(object),
  ...(isEvent(start) ? [{ value: ADD_ENTRY, label: "Add an entry" }] : []),
];

export const newAutomation = (object: Fields & Actions): AutomationEdit => ({
  key: crypto.randomUUID(),
  id: null,
  start: startOptions(object)[0]?.value ?? "",
  days: "1",
  first: false,
  picks: [],
  action: automaticActions(object)[0]?.value ?? "",
  match: "",
  adds: {},
});

const picksOf = (start: Start): string[] => ("programs" in start ? start.programs : "products" in start ? start.products : undefined) ?? [];

export const editAutomations = (
  automations: readonly Schemas["AppAutomation"][] = [],
  { actions, fields }: Fields & Actions,
): AutomationEdit[] =>
  automations.map(({ id, start, action, match, adds }) => ({
    key: crypto.randomUUID(),
    id,
    start: start.kind === "date" ? dateKey(start.field) : start.kind,
    days: start.kind === "date" ? String(start.days) : "1",
    first: start.kind === "booking.confirmed" && start.first === true,
    picks: picksOf(start),
    action: adds ? ADD_ENTRY : (actions.find((candidate) => candidate.id === action)?.key ?? ""),
    match: match ?? "",
    adds: Object.fromEntries((adds ?? []).map((fill) => writeFill(fields, fill))),
  }));

function readStart({ start, days, picks, first }: AutomationEdit): Start {
  if (isSave(start)) return { kind: start };
  if (start === "sale.paid") return { kind: start, ...(picks.length ? { products: picks } : {}) };
  if (isEvent(start)) {
    const programs = picks.length ? { programs: picks } : {};
    return start === "booking.confirmed" && first ? { kind: start, ...programs, first: true } : { kind: start, ...programs };
  }
  return { kind: "date", field: start.slice(dateKey("").length), days: Number(days) };
}

function readWork({ fields }: Fields, { start, action, match, adds }: AutomationEdit, actionId: string): Omit<Schemas["AppAutomation"], "id" | "start"> {
  if (action === ADD_ENTRY) return { adds: fields.flatMap((field) => readFill(field, adds[field.key])) };
  return { action: actionId, ...(isEvent(start) ? { match } : {}) };
}

export function automationManifest(
  { fields, automations }: Pick<ObjectEdit, "fields" | "automations">,
  actionIds: ReadonlyMap<string, string>,
  slugFor: (label: string, taken: ReadonlySet<string>) => string,
): Schemas["AppAutomation"][] {
  const taken = new Set(automations.flatMap(({ id }) => id ?? []));
  return automations.map((automation) => {
    const action = actionIds.get(automation.action) ?? "";
    const id = automation.id ?? slugFor(action || "Add entry", taken);
    taken.add(id);
    return { id, start: readStart(automation), ...readWork({ fields }, automation, action) };
  });
}

export function automationProblem(object: ObjectEdit, automation: AutomationEdit): string | null {
  const { key, start, action, match, adds } = automation;
  if (!startOptions(object).some(({ value }) => value === start)) return "Choose when it runs";
  if (!runOptions(object, start).some(({ value }) => value === action)) return "Choose an action that can run on its own";
  if (action === ADD_ENTRY) {
    const wrong = object.fields.findIndex((field) => !fillFits(field, start, adds[field.key]));
    if (wrong >= 0) return `Choose a value for ${labelOf(object.fields[wrong]!, wrong)}`;
    if (object.fields.every((field) => readFill(field, adds[field.key]).length === 0)) return "Choose at least one value";
  } else if (isEvent(start) && !matchOptions(object, start).some(({ value }) => value === match)) {
    return `Add a Member or ${start === "sale.paid" ? "Sale" : "Program"} field to find the entries`;
  }
  const written = (item: AutomationEdit) => JSON.stringify([readStart(item), readWork(object, item, item.action)]);
  const same = object.automations.find((other) => written(other) === written(automation));
  return same && same.key !== key ? "Another automation does the same" : null;
}
