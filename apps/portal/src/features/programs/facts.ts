import type { Schemas } from "@flowfokus/api";
import { PROGRAM_KIND_LABEL, currencyDigits } from "../../lib/format";
import { PROGRAM_KINDS } from "../../lib/validate";
import type { FilterField } from "@/components/parts/FilterBar";
import { matchesFilter, type ActiveFilter, type SortState } from "@/lib/list-parts";

type ListItem = Schemas["ProgramListItem"];
type Kind = Schemas["ProgramKind"];
type Host = Schemas["ProgramHost"];

export interface ProgramsSearch {
  kind?: string;
  kind_not?: true;
  visibility?: string;
  visibility_not?: true;
  q?: string;
}

export type Visibility = "published" | "staff_only";

const KIND_FILTERS: { value: Kind; label: string }[] = PROGRAM_KINDS.map((value) => ({ value, label: PROGRAM_KIND_LABEL[value] }));
const VISIBILITY_FILTERS: { value: Visibility; label: string }[] = [
  { value: "published", label: "Published" },
  { value: "staff_only", label: "Staff only" },
];

export interface ProgramsFilter {
  kind: Kind[];
  kindNot: boolean;
  visibility: Visibility[];
  visibilityNot: boolean;
}

export const NO_FILTER: ProgramsFilter = { kind: [], kindNot: false, visibility: [], visibilityNot: false };

function text(value: unknown, max: number): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim().slice(0, max) : undefined;
}

function pick<T extends string>(value: string | undefined, allowed: readonly { value: T }[]): T[] {
  const wanted = new Set((value ?? "").split(","));
  return allowed.map((item) => item.value).filter((item) => wanted.has(item));
}

function negation(value: unknown, values: readonly string[]): boolean {
  return values.length > 0 && (value === true || value === "true");
}

export function readProgramsSearch(search: Record<string, unknown>): ProgramsSearch {
  const clean: ProgramsSearch = {};
  const kind = pick(text(search.kind, 100), KIND_FILTERS);
  const visibility = pick(text(search.visibility, 100), VISIBILITY_FILTERS);
  const q = text(search.q, 200);
  if (kind.length) clean.kind = kind.join(",");
  if (negation(search.kind_not, kind)) clean.kind_not = true;
  if (visibility.length) clean.visibility = visibility.join(",");
  if (negation(search.visibility_not, visibility)) clean.visibility_not = true;
  if (q) clean.q = q;
  return clean;
}

export function filterFromSearch(search: ProgramsSearch): ProgramsFilter {
  const kind = pick(search.kind, KIND_FILTERS);
  const visibility = pick(search.visibility, VISIBILITY_FILTERS);
  return { kind, kindNot: negation(search.kind_not, kind), visibility, visibilityNot: negation(search.visibility_not, visibility) };
}

export function activeFilters(filter: ProgramsFilter): ActiveFilter[] {
  return [
    ...(filter.kind.length ? [{ field: "kind", values: filter.kind, negated: filter.kindNot }] : []),
    ...(filter.visibility.length ? [{ field: "visibility", values: filter.visibility, negated: filter.visibilityNot }] : []),
  ];
}

export function searchFromFilters(filters: readonly ActiveFilter[]): Pick<ProgramsSearch, "kind" | "kind_not" | "visibility" | "visibility_not"> {
  const kind = filters.find((filter) => filter.field === "kind");
  const visibility = filters.find((filter) => filter.field === "visibility");
  return {
    ...(kind?.values.length ? { kind: kind.values.join(",") } : {}),
    ...(kind?.values.length && kind.negated ? { kind_not: true as const } : {}),
    ...(visibility?.values.length ? { visibility: visibility.values.join(",") } : {}),
    ...(visibility?.values.length && visibility.negated ? { visibility_not: true as const } : {}),
  };
}

function visibilityOf(program: Pick<ListItem, "published">): Visibility {
  return program.published ? "published" : "staff_only";
}

export function programFilterFields(counts: Record<Kind | Visibility, number>): FilterField[] {
  return [
    { key: "kind", label: "Kind", options: KIND_FILTERS.map((item) => ({ ...item, count: counts[item.value] })) },
    { key: "visibility", label: "Visibility", options: VISIBILITY_FILTERS.map((item) => ({ ...item, count: counts[item.value] })) },
  ];
}

export function filterPrograms(programs: ListItem[], filter: ProgramsFilter, q: string): ListItem[] {
  const needle = q.trim().toLocaleLowerCase();
  const kind: ActiveFilter = { field: "kind", values: filter.kind, negated: filter.kindNot };
  const visibility: ActiveFilter = { field: "visibility", values: filter.visibility, negated: filter.visibilityNot };
  return programs
    .filter((program) => !filter.kind.length || matchesFilter(kind, program.kind))
    .filter((program) => !filter.visibility.length || matchesFilter(visibility, visibilityOf(program)))
    .filter(
      (program) =>
        !needle ||
        program.name.toLocaleLowerCase().includes(needle) ||
        (program.host_name ?? "").toLocaleLowerCase().includes(needle),
    );
}

export function programCounts(programs: ListItem[]): Record<Kind | Visibility, number> {
  const counts: Record<Kind | Visibility, number> = { group_class: 0, event: 0, appointment: 0, published: 0, staff_only: 0 };
  for (const program of programs) {
    counts[program.kind] += 1;
    counts[visibilityOf(program)] += 1;
  }
  return counts;
}

export const PROGRAM_SORT_FIELDS = [
  { value: "name", label: "Program" },
  { value: "host", label: "Host" },
  { value: "upcoming", label: "Upcoming" },
] as const;

export const DEFAULT_PROGRAM_SORT: SortState = { column: "name", direction: "asc" };

export type ProgramColumnId = "host" | "upcoming";
export const DEFAULT_PROGRAM_COLUMNS: Record<ProgramColumnId, boolean> = { host: true, upcoming: true };

export function isDefaultDisplay(sort: SortState, columns: Record<ProgramColumnId, boolean>): boolean {
  return (
    sort.column === DEFAULT_PROGRAM_SORT.column &&
    sort.direction === DEFAULT_PROGRAM_SORT.direction &&
    columns.host === DEFAULT_PROGRAM_COLUMNS.host &&
    columns.upcoming === DEFAULT_PROGRAM_COLUMNS.upcoming
  );
}

export function sortPrograms(programs: readonly ListItem[], sort: SortState): ListItem[] {
  const sign = sort.direction === "asc" ? 1 : -1;
  const byName = (a: ListItem, b: ListItem) => a.name.localeCompare(b.name, "en", { sensitivity: "base" });
  const compare = (a: ListItem, b: ListItem) => {
    if (sort.column === "host") {
      if (!a.host_name !== !b.host_name) return a.host_name ? -1 : 1;
      return sign * (a.host_name ?? "").localeCompare(b.host_name ?? "", "en", { sensitivity: "base" });
    }
    if (sort.column === "upcoming") return sign * (a.upcoming_count - b.upcoming_count);
    return sign * byName(a, b);
  };
  return [...programs].sort((a, b) => compare(a, b) || byName(a, b));
}

export function lengthText(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (!hours) return `${rest} min`;
  return rest ? `${hours} h ${rest} min` : `${hours} h`;
}

export function upcomingText(count: number): string {
  if (count === 0) return "None";
  return `${count} ${count === 1 ? "session" : "sessions"}`;
}

export type PriceState = "on_sale" | "off_sale" | "archived";

export function priceState(price: Pick<Schemas["Price"], "available" | "archived_at">): PriceState {
  if (price.archived_at) return "archived";
  return price.available ? "on_sale" : "off_sale";
}

export const PRICE_STATE_LABEL: Record<PriceState, string> = { on_sale: "On sale", off_sale: "Off sale", archived: "Archived" };

export function bookableSessions(occurrences: Schemas["Occurrence"][]): Schemas["Occurrence"][] {
  return occurrences.filter((occurrence) => occurrence.bookable);
}

export function ticketPrices(program: Pick<Schemas["ProgramDetail"], "ticket">): Schemas["Price"][] {
  return [...(program.ticket?.prices ?? [])].sort((a, b) => a.label.localeCompare(b.label, "en", { sensitivity: "base" }));
}

export function pricesOnSale(program: Pick<Schemas["ProgramDetail"], "ticket">): Schemas["Price"][] {
  return (program.ticket?.prices ?? []).filter((price) => priceState(price) === "on_sale");
}

export function siteScheduleUrl(slug: string, portalHostname: string): string {
  const local = portalHostname === "localhost" || portalHostname === "127.0.0.1" || portalHostname.endsWith(".localhost");
  return local ? `http://${slug}.localhost:4002/schedule` : `https://${slug}.flowfokus.com/schedule`;
}

const MAX_WEEKS = 26;

export const WEEK_OPTIONS = Array.from({ length: MAX_WEEKS }, (_, index) => ({
  value: String(index + 1),
  label: index === 0 ? "1 week" : `${index + 1} weeks`,
}));

export const VISIBILITY_OPTIONS = [
  { value: "staff_only", label: "Staff only" },
  { value: "published", label: "Published" },
];

export function todayIn(timeZone: string, now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, dateStyle: "short" }).format(now);
}

function dateAt(day: string): Date {
  return new Date(`${day}T00:00:00Z`);
}

export function lastDate(day: string, weeks: number): string {
  const date = dateAt(day);
  date.setUTCDate(date.getUTCDate() + 7 * (Math.max(weeks, 1) - 1));
  return date.toISOString().slice(0, 10);
}

export function endClock(time: string, minutes: number): string {
  const match = /^(\d{2}):(\d{2})$/.exec(time);
  if (!match) return "";
  const total = (Number(match[1]) * 60 + Number(match[2]) + minutes) % (24 * 60);
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

export function dayLabel(day: string): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" })
    .format(dateAt(day))
    .replace(",", "");
}

export const WEEKDAYS = [1, 2, 3, 4, 5, 6, 0] as const;

const SHORT_DAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const LONG_DAY = ["Sundays", "Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays"];

export function weekdayOf(day: string): number {
  return dateAt(day).getUTCDay();
}

export function weekdayName(weekday: number): string {
  return SHORT_DAY[weekday] ?? "";
}

export function followDate(weekdays: readonly number[], from: string, to: string): number[] {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(to)) return [...weekdays];
  const untouched = weekdays.length === 1 && /^\d{4}-\d{2}-\d{2}$/.test(from) && weekdays[0] === weekdayOf(from);
  return untouched ? [weekdayOf(to)] : [...weekdays];
}

function daysText(weekdays: readonly number[]): string {
  const ordered = WEEKDAYS.filter((day) => weekdays.includes(day));
  const [first] = ordered;
  const last = ordered.at(-1);
  if (first === undefined || last === undefined) return "";
  if (ordered.length === 1) return LONG_DAY[first] ?? "";
  const run = ordered.every((day, index) => index === 0 || WEEKDAYS.indexOf(day) === WEEKDAYS.indexOf(ordered[index - 1] ?? day) + 1);
  if (run && ordered.length >= 3) return `${weekdayName(first)} to ${weekdayName(last)}`;
  return ordered.map(weekdayName).join(", ");
}

export interface SessionPlan {
  date: string;
  time: string;
  weeks: number;
  weekdays: readonly number[];
}

export function planDates(plan: SessionPlan): string[] {
  const days = Array.from({ length: Math.max(plan.weeks, 1) * 7 }, (_, offset) => {
    const date = dateAt(plan.date);
    date.setUTCDate(date.getUTCDate() + offset);
    return date.toISOString().slice(0, 10);
  });
  return days.filter((day) => plan.weekdays.includes(weekdayOf(day)));
}

export function planSummary(plan: SessionPlan): { count: string; detail: string } {
  const dates = planDates(plan);
  const count = `${dates.length} ${dates.length === 1 ? "session" : "sessions"}`;
  const first = dates[0];
  const last = dates.at(-1);
  if (!first || !last) return { count, detail: "" };
  if (dates.length === 1) return { count, detail: `${dayLabel(first)}, ${plan.time}` };
  const short = (day: string) => dayLabel(day).replace(/^\w+ /, "");
  return { count, detail: `${daysText(plan.weekdays)}, ${plan.time} · ${short(first)} to ${short(last)}` };
}

export function datesByMonth(dates: readonly string[]): { month: string; days: { date: string; label: string }[] }[] {
  const monthName = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", month: "long", year: "numeric" });
  const dayName = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", weekday: "short", day: "numeric" });
  const months: { month: string; days: { date: string; label: string }[] }[] = [];
  for (const date of dates) {
    const month = monthName.format(dateAt(date));
    const day = { date, label: dayName.format(dateAt(date)).replace(",", "") };
    const last = months.at(-1);
    if (last?.month === month) last.days.push(day);
    else months.push({ month, days: [day] });
  }
  return months;
}

export type PlanErrors = Partial<Record<"date" | "time" | "weeks" | "weekdays", string>>;

export function checkPlan(plan: { date: string; time: string; weeks: string; weekdays: readonly number[] }): PlanErrors {
  const errors: PlanErrors = {};
  if (!/^\d{4}-\d{2}-\d{2}$/.test(plan.date)) errors.date = "Choose the first date.";
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(plan.time)) errors.time = "Choose a start time.";
  if (!/^\d{1,2}$/.test(plan.weeks) || Number(plan.weeks) < 1 || Number(plan.weeks) > MAX_WEEKS) errors.weeks = `Repeat for 1 to ${MAX_WEEKS} weeks.`;
  if (plan.weekdays.length === 0) errors.weekdays = "Choose at least one day.";
  return errors;
}

export function sessionsAdded(added: number, weeks: number, capacity: number): { title: string; body: string } {
  const count = Math.max(added, 0);
  return {
    title: count === 1 ? "1 session added" : `${count} sessions added`,
    body: count < weeks ? "Sessions that already existed were skipped." : `Each session has ${capacity} ${capacity === 1 ? "spot" : "spots"}.`,
  };
}

export interface ProgramDraft {
  name: string;
  kind: Kind;
  locationId: string;
  hostIds: string[];
  duration: string;
  capacity: string;
  description: string;
  published: boolean;
}

export type DraftErrors = Partial<Record<"name" | "location" | "duration" | "capacity", string>>;

const LENGTHS = [15, 30, 45, 60, 75, 90, 120, 180, 240];

export function lengthChoices(current: number): number[] {
  return LENGTHS.includes(current) || !Number.isInteger(current) || current < 1 ? LENGTHS : [...LENGTHS, current].sort((a, b) => a - b);
}

export function checkDraft(draft: ProgramDraft): DraftErrors {
  const errors: DraftErrors = {};
  if (!draft.name.trim()) errors.name = "Enter a name.";
  if (!draft.locationId) errors.location = "Choose where it happens.";
  const capacity = draft.capacity.trim();
  if (!/^\d{1,5}$/.test(capacity) || Number(capacity) < 1 || Number(capacity) > 10_000) errors.capacity = "Enter 1 to 10,000.";
  const duration = draft.duration.trim();
  if (!/^\d{1,4}$/.test(duration) || Number(duration) < 1 || Number(duration) > 1_440) errors.duration = "Choose a length.";
  return errors;
}

export function draftFields(draft: ProgramDraft) {
  return {
    name: draft.name.trim(),
    description: draft.description.trim() || null,
    location_id: draft.locationId,
    capacity: Number(draft.capacity.trim()),
    duration_minutes: Number(draft.duration.trim()),
    host_ids: draft.hostIds,
    published: draft.published,
  };
}

export function kindCapacity(kind: Kind, capacity: string): string {
  return kind === "appointment" ? "1" : capacity;
}

export function draftChanged(draft: ProgramDraft, start: ProgramDraft): boolean {
  return (Object.keys(start) as (keyof ProgramDraft)[]).some((key) =>
    key === "hostIds" ? draft.hostIds.join() !== start.hostIds.join() : draft[key] !== start[key],
  );
}

export function hostOptions(staff: readonly Host[], current: readonly Host[]): Host[] {
  const known = new Set(staff.map((host) => host.id));
  return [...staff, ...current.filter((host) => !known.has(host.id))];
}

export function hostNames(ids: readonly string[], hosts: readonly Host[]): string {
  const names = new Map(hosts.map((host) => [host.id, host.name]));
  return ids.map((id) => names.get(id)).filter(Boolean).join(", ");
}

export type TicketErrors = Partial<Record<"label" | "amount", string>>;

export function checkTicket(label: string, amountMinor: number | null, currency: string): TicketErrors {
  const errors: TicketErrors = {};
  if (!label.trim()) errors.label = "Enter a name, for example Drop-in.";
  if (amountMinor === null) errors.amount = currencyDigits(currency) > 0 ? "Enter a price, like 25.50." : "Enter a price, like 25.";
  return errors;
}

export function serverField(messages: string[] | undefined, label: string): string | undefined {
  if (!messages?.length) return undefined;
  return `${label} ${messages.join(", ")}.`;
}
