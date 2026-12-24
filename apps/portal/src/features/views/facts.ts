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

export function viewData(sources: readonly Source[]): { entries: ViewEntry[]; records: Record<string, ViewEntry[]> } {
  const [first, ...others] = sources;
  return {
    entries: (first?.table.entries ?? []).map(toViewEntry),
    records: Object.fromEntries(others.map(({ as, table }) => [as, table.entries.map(toViewEntry)])),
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
