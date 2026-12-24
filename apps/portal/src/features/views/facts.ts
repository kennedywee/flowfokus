import type { Schemas } from "@flowfokus/api";
import { assignLanes } from "../calendar/facts";

export type Source = Schemas["AppShownView"]["sources"][number];
export type Entry = Schemas["ObjectEntry"];
export type Values = Schemas["FormValues"];

export interface ViewEntry {
  id: string;
  name: string;
  values: Entry["values"];
  names: Record<string, string>;
  actions: string[];
}

const toViewEntry = ({ id, display_name, values, references, available_actions }: Entry): ViewEntry => ({
  id,
  name: display_name,
  values,
  names: Object.fromEntries(Object.entries(references).map(([field, { name }]) => [field, name])),
  actions: available_actions,
});

export type PageRecord = Schemas["AppShownView"]["record"];

export function viewData(sources: readonly Source[], record?: PageRecord): { entries: ViewEntry[]; records: Record<string, ViewEntry[]>; record?: ViewEntry } {
  const [first, ...others] = sources;
  return {
    entries: (first?.table.entries ?? []).map(toViewEntry),
    records: Object.fromEntries(others.map(({ as, table }) => [as, table.entries.map(toViewEntry)])),
    ...(record ? { record: toViewEntry(record.entry) } : {}),
  };
}

export function findEntry(sources: readonly Source[], id: string): { table: Schemas["AppTable"]; entry: Entry } | null {
  for (const { table } of sources) {
    const entry = table.entries.find((candidate) => candidate.id === id);
    if (entry) return { table, entry };
  }
  return null;
}

export function mergeValues(before: Values, changes: Readonly<Record<string, unknown>>): Values {
  const merged = { ...before, ...changes };
  return Object.fromEntries(Object.entries(merged).filter(([, value]) => value !== null && value !== undefined && value !== "")) as Values;
}

export const needsQuestion = ({ asks, sale }: Schemas["AppAction"], answers: Values) => Boolean(sale) || asks.some((field) => answers[field] === undefined);

export const lacksValue = (fields: readonly Schemas["FormField"][], values: Values) =>
  fields.some(({ id, required }) => required && values[id] === undefined);

const MAX_TOGETHER = 50;

export type TogetherStep =
  | { add: string; values?: Record<string, unknown> }
  | { change: { id: string }; values?: Record<string, unknown> }
  | { run: { id: string }; action: string; answers?: Record<string, unknown> };
type EntryChange = Schemas["EntryChange"];

// WHY: A new entry on the page of a member belongs to that member, so the code does not have to say it.
export const linkedValues = (source: unknown, values: unknown, record: PageRecord): Record<string, unknown> => ({
  ...(source === "entries" && record ? { [record.reference_field]: record.entry.id } : {}),
  ...(isObject(values) ? values : {}),
});

const isEmpty = (value: unknown) => value === null || value === undefined || value === "";
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;

function planStep(sources: readonly Source[], step: unknown, touched: Set<string>, record: PageRecord): EntryChange | string {
  if (!isObject(step)) return "A change is not valid";
  if ("add" in step) {
    const table = sources.find(({ as }) => as === step.add)?.table;
    if (!table?.object_id) return "Entries cannot be added here";
    const values = mergeValues({}, linkedValues(step.add, step.values, record));
    return lacksValue(table.fields, values) ? `${table.object_name} needs more values` : { kind: "add", object_id: table.object_id, values };
  }
  const target = "run" in step ? step.run : step.change;
  const found = isObject(target) ? findEntry(sources, String(target.id)) : null;
  if (!found?.table.object_id) return "This cannot be changed here";
  const { table, entry } = found;
  const at = { object_id: found.table.object_id, entry_id: entry.id };
  const isFirst = !touched.has(entry.id);
  touched.add(entry.id);
  if (!("run" in step)) {
    const changes = Object.entries(isObject(step.values) ? step.values : {});
    return {
      kind: "change",
      ...at,
      values: mergeValues({}, Object.fromEntries(changes)),
      clear: changes.flatMap(([id, value]) => (isEmpty(value) ? [id] : [])),
      ...(isFirst ? { updated_at: entry.updated_at } : {}),
    };
  }
  const action = table.actions.find(({ id }) => id === step.action);
  // WHY: An earlier change can offer an action that the entry does not offer yet, so only the backend knows for a second one.
  if (!action || (isFirst && !entry.available_actions.includes(action.id))) return "This is not possible now";
  const values = mergeValues({}, isObject(step.answers) ? step.answers : {});
  return needsQuestion(action, values) ? `${action.label} needs an answer` : { kind: "run", ...at, action_id: action.id, values };
}

export function planTogether(sources: readonly Source[], steps: unknown, record?: PageRecord): { ok: true; changes: EntryChange[] } | { ok: false; problem: string } {
  if (!Array.isArray(steps) || steps.length === 0) return { ok: false, problem: "Nothing was picked" };
  if (steps.length > MAX_TOGETHER) return { ok: false, problem: `At most ${MAX_TOGETHER} changes fit in one step` };
  const touched = new Set<string>();
  const planned = steps.map((step) => planStep(sources, step, touched, record));
  const problem = planned.find((step) => typeof step === "string");
  return problem === undefined ? { ok: true, changes: planned as EntryChange[] } : { ok: false, problem };
}

const STEP_MINUTES = 15;

export const minutesOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
export const timeOf = (minutes: number) => {
  const step = Math.round(minutes / STEP_MINUTES) * STEP_MINUTES;
  return `${String(Math.floor(step / 60)).padStart(2, "0")}:${String(step % 60).padStart(2, "0")}`;
};

export interface ScheduleItem {
  id: string;
  column: string;
  start: string;
  end: string;
  title: string;
  text?: string;
  tone?: string;
}

const MIN_MINUTES = 20;

export function placeSchedule(items: readonly ScheduleItem[], from: string, to: string) {
  const spans = items
    .map((item) => {
      const start = minutesOf(item.start);
      const end = minutesOf(item.end) > start ? minutesOf(item.end) : 24 * 60;
      return { item, start, end: Math.max(end, start + MIN_MINUTES), lane: 0, lanes: 1 };
    })
    .sort((a, b) => a.start - b.start);
  for (const column of new Set(items.map(({ column: id }) => id))) assignLanes(spans.filter(({ item }) => item.column === column));
  return {
    first: Math.floor(Math.min(minutesOf(from), ...spans.map(({ start }) => start)) / 60),
    last: Math.ceil(Math.max(minutesOf(to), ...spans.map(({ end }) => end)) / 60),
    spans,
  };
}

export function listDays(first: string, count: number): string[] {
  const day = new Date(`${first}T00:00:00Z`);
  return Array.from({ length: count }, (_, index) => {
    const next = new Date(day);
    next.setUTCDate(day.getUTCDate() + index);
    return next.toISOString().slice(0, 10);
  });
}

export const nowIn = (timeZone: string, date = new Date()) =>
  new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(date);
