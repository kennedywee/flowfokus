import type { Schemas } from "@flowfokus/api";
import { clockTime, dayKey, filterPrograms, readPrograms, sessionState, shiftDay } from "../schedule/facts";

type Entry = Schemas["ScheduleEntry"];
type Kind = Schemas["ProgramKind"];

export type CalendarView = "day" | "week";
export type CalendarGroup = "none" | "program" | "host";

const DEFAULT_VIEW: CalendarView = "day";
const DEFAULT_GROUP: CalendarGroup = "host";

export const KINDS: readonly { kind: Kind; slug: string; label: string; icon: "groupClass" | "appointment" | "event" }[] = [
  { kind: "group_class", slug: "class", label: "Classes", icon: "groupClass" },
  { kind: "appointment", slug: "appointment", label: "Appointments", icon: "appointment" },
  { kind: "event", slug: "event", label: "Events", icon: "event" },
];

const DATE = /^\d{4}-\d{2}-\d{2}$/;

function isRealDay(value: string): boolean {
  if (!DATE.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

export interface CalendarSearch {
  date?: string;
  view?: "week";
  group?: "none" | "program";
  program?: string;
  hide?: string;
}

export function readCalendarSearch(search: Record<string, unknown>): CalendarSearch {
  const clean: CalendarSearch = {};
  if (typeof search.date === "string" && isRealDay(search.date)) {
    clean.date = search.date;
  }
  if (search.view === "week") clean.view = "week";
  if (search.group === "none" || search.group === "program") clean.group = search.group;
  const programs = readPrograms(typeof search.program === "string" ? search.program : undefined);
  if (programs.length) clean.program = programs.join(",");
  const hide = hiddenParam(readHidden(typeof search.hide === "string" ? search.hide : undefined));
  if (hide) clean.hide = hide;
  return clean;
}

export function readHidden(value: string | undefined): Kind[] {
  if (!value) return [];
  const slugs = new Set(value.split(","));
  return KINDS.filter((item) => slugs.has(item.slug)).map((item) => item.kind);
}

export function hiddenParam(hidden: readonly Kind[]): string | undefined {
  const slugs = KINDS.filter((item) => hidden.includes(item.kind)).map((item) => item.slug);
  return slugs.length ? slugs.join(",") : undefined;
}

export function viewOf(search: CalendarSearch): CalendarView {
  return search.view ?? DEFAULT_VIEW;
}

export function groupOf(search: CalendarSearch): CalendarGroup {
  return search.group ?? DEFAULT_GROUP;
}

export function groupParam(group: CalendarGroup): CalendarSearch["group"] {
  return group === DEFAULT_GROUP ? undefined : (group as "none" | "program");
}

function weekdayIndex(day: string): number {
  return (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7;
}

export function weekStart(day: string): string {
  return shiftDay(day, -weekdayIndex(day));
}

export function rangeFor(view: CalendarView, date: string): { from: string; days: number } {
  return view === "week" ? { from: weekStart(date), days: 7 } : { from: date, days: 1 };
}

export function stepDate(view: CalendarView, date: string, direction: -1 | 1): string {
  return shiftDay(date, direction * (view === "week" ? 7 : 1));
}

function dayParts(day: string, options: Intl.DateTimeFormatOptions): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", ...options }).format(new Date(`${day}T00:00:00Z`));
}

function shortDate(day: string): string {
  return dayParts(day, { weekday: "short", day: "numeric", month: "short" }).replace(",", "");
}

export function weekLabel(from: string): string {
  const last = shiftDay(from, 6);
  const sameMonth = dayParts(from, { month: "short" }) === dayParts(last, { month: "short" });
  const start = sameMonth ? dayParts(from, { weekday: "short", day: "numeric" }) : shortDate(from);
  return `${start.replace(",", "")} – ${shortDate(last)}`;
}

export function rangeText(view: CalendarView, date: string): string {
  return view === "week" ? weekLabel(weekStart(date)) : shortDate(date);
}

export function longDate(day: string): string {
  return dayParts(day, { weekday: "long", day: "numeric", month: "long", year: "numeric" }).replace(",", "");
}

export function weekDays(from: string): string[] {
  return Array.from({ length: 7 }, (_, index) => shiftDay(from, index));
}

export function dayHead(day: string): { weekday: string; date: string } {
  return { weekday: dayParts(day, { weekday: "short" }), date: dayParts(day, { day: "numeric" }) };
}

export function kindCounts(entries: readonly Entry[]): Record<Kind, number> {
  const counts: Record<Kind, number> = { group_class: 0, appointment: 0, event: 0 };
  for (const entry of entries) counts[entry.program.kind] += 1;
  return counts;
}

function filterKinds(entries: readonly Entry[], hidden: readonly Kind[]): Entry[] {
  return hidden.length ? entries.filter((entry) => !hidden.includes(entry.program.kind)) : [...entries];
}

export function applyFilters(entries: readonly Entry[], programs: readonly string[], hidden: readonly Kind[]) {
  const byProgram = filterPrograms([...entries], [...programs]);
  return { counts: kindCounts(byProgram), shown: filterKinds(byProgram, hidden) };
}

export interface CalendarGroupData {
  key: string;
  label: string;
  entries: Entry[];
}

const NO_HOST = "No host";
const NO_HOST_KEY = "no-host";

function keyedGroups(entry: Entry, group: Exclude<CalendarGroup, "none">): { key: string; label: string }[] {
  if (group === "program") return [{ key: entry.program.id, label: entry.program.name }];
  const hosts = entry.program.hosts;
  return hosts.length ? hosts.map((host) => ({ key: host.id, label: host.name })) : [{ key: NO_HOST_KEY, label: NO_HOST }];
}

export function groupEntries(entries: readonly Entry[], group: CalendarGroup): CalendarGroupData[] {
  if (group === "none") return entries.length ? [{ key: "all", label: "All sessions", entries: [...entries] }] : [];
  const groups = new Map<string, CalendarGroupData>();
  for (const entry of entries) {
    for (const { key, label } of keyedGroups(entry, group)) {
      const found = groups.get(key);
      if (found) found.entries.push(entry);
      else groups.set(key, { key, label, entries: [entry] });
    }
  }
  return [...groups.values()].sort((a, b) => {
    if (group === "host") {
      if (a.key === NO_HOST_KEY) return 1;
      if (b.key === NO_HOST_KEY) return -1;
    }
    return a.label.localeCompare(b.label) || a.key.localeCompare(b.key);
  });
}

type FreeTime = Schemas["FreeTime"];

export function withFreeHosts(groups: readonly CalendarGroupData[], free: readonly FreeTime[]): CalendarGroupData[] {
  const known = new Set(groups.map(({ key }) => key));
  const added = new Map(free.filter(({ host }) => !known.has(host.id)).map(({ host }) => [host.id, host.name]));
  return [...groups, ...[...added].map(([key, label]) => ({ key, label, entries: [] }))].sort(
    (a, b) => Number(a.key === NO_HOST_KEY) - Number(b.key === NO_HOST_KEY) || a.label.localeCompare(b.label) || a.key.localeCompare(b.key),
  );
}

export function freeOnDay(free: readonly FreeTime[], hostId: string, day: string, timeZone: string) {
  return free
    .filter((time) => time.host.id === hostId && dayKey(time.starts_at, timeZone) === day)
    .map((time) => ({
      id: `free ${time.host.id} ${time.starts_at}`,
      time,
      start: minutesOfDay(time.starts_at, timeZone),
      end: minutesOfDay(time.ends_at, timeZone),
      lane: 0,
      lanes: 1,
    }));
}

export function onDay(entries: readonly Entry[], day: string, timeZone: string): Entry[] {
  return entries.filter((entry) => dayKey(entry.starts_at, timeZone) === day).sort(byStart);
}

function byStart(a: Entry, b: Entry): number {
  return Date.parse(a.starts_at) - Date.parse(b.starts_at) || a.id.localeCompare(b.id);
}

const AXIS_START = 6;
const AXIS_END = 22;
export const MIN_MINUTES = 30;

export function minutesOfDay(iso: string, timeZone: string): number {
  const [hours = 0, minutes = 0] = clockTime(iso, timeZone).split(":").map(Number);
  return hours * 60 + minutes;
}

export interface Placed {
  entry: Entry;
  start: number;
  end: number;
  lane: number;
  lanes: number;
}

export function placeColumn(entries: readonly Entry[], timeZone: string): Placed[] {
  const sorted = [...entries].sort(byStart);
  const placed: Placed[] = sorted.map((entry) => {
    const start = minutesOfDay(entry.starts_at, timeZone);
    const length = Math.max(0, Math.round((Date.parse(entry.ends_at) - Date.parse(entry.starts_at)) / 60000));
    return { entry, start, end: Math.min(24 * 60, start + Math.max(MIN_MINUTES, length)), lane: 0, lanes: 1 };
  });
  assignLanes(placed);
  return placed;
}

export function assignLanes(placed: readonly Omit<Placed, "entry">[]): void {
  let cluster: Omit<Placed, "entry">[] = [];
  let clusterEnd = -1;
  const close = () => {
    const lanes = Math.max(1, ...cluster.map((item) => item.lane + 1));
    for (const item of cluster) item.lanes = lanes;
    cluster = [];
  };
  for (const item of placed) {
    if (cluster.length && item.start >= clusterEnd) close();
    const taken = new Set(cluster.filter((other) => other.end > item.start).map((other) => other.lane));
    let lane = 0;
    while (taken.has(lane)) lane += 1;
    item.lane = lane;
    cluster.push(item);
    clusterEnd = Math.max(clusterEnd, item.end);
  }
  close();
}

export function axisFor(placed: readonly Pick<Placed, "start" | "end">[]): { start: number; end: number } {
  let start = AXIS_START;
  let end = AXIS_END;
  for (const item of placed) {
    start = Math.min(start, Math.floor(item.start / 60));
    end = Math.max(end, Math.ceil(item.end / 60));
  }
  return { start, end: Math.min(24, end) };
}

export function hourLabel(hour: number): string {
  return String(hour).padStart(2, "0");
}

export function nowMinutes(day: string, now: Date, timeZone: string): number | null {
  return dayKey(now.toISOString(), timeZone) === day ? minutesOfDay(now.toISOString(), timeZone) : null;
}

export function nowGeometry(nowAt: number | null, axis: { start: number; end: number }, hour: number): { wash: number; line: number | null } {
  if (nowAt === null) return { wash: 0, line: null };
  const top = ((nowAt - axis.start * 60) / 60) * hour;
  const height = (axis.end - axis.start) * hour;
  return { wash: Math.min(Math.max(top, 0), height), line: top >= 0 && top <= height ? top : null };
}

export function blockStatus(entry: Entry, now: Date): string {
  const state = sessionState(entry, now);
  const { kind } = entry.program;
  if (state === "cancelled") return entry.cancel_reason ? `Cancelled · ${entry.cancel_reason}` : "Cancelled";
  if (kind === "appointment") return entry.spots_taken > 0 ? "Booked" : entry.from_open_time ? "Reserved" : "Open";
  return `${entry.spots_taken} of ${entry.capacity}`;
}

export function blockLabel(entry: Entry, timeZone: string, kindLabel: string, now: Date): string {
  const state = sessionState(entry, now);
  const parts = [
    entry.program.name,
    kindLabel,
    `${clockTime(entry.starts_at, timeZone)} to ${clockTime(entry.ends_at, timeZone)}`,
    entry.program.host_name ? `host ${entry.program.host_name}` : "no host",
  ];
  if (state === "cancelled") parts.push(entry.cancel_reason ? `cancelled, ${entry.cancel_reason}` : "cancelled");
  else if (entry.program.kind === "appointment") parts.push(blockStatus(entry, now).toLowerCase());
  else if (entry.program.kind === "event") parts.push(`${entry.spots_taken} of ${entry.capacity} spots taken`);
  else parts.push(`${entry.spots_taken} of ${entry.capacity} booked`);
  if (state === "full" && entry.program.kind !== "appointment") parts.push("full");
  if (state === "ended") parts.push("ended");
  return parts.join(", ");
}

export interface NavItem {
  id: string;
  x: number;
  y: number;
  start: number;
}

function cell(items: readonly NavItem[], x: number, y: number): NavItem[] {
  return items.filter((item) => item.x === x && item.y === y).sort((a, b) => a.start - b.start || a.id.localeCompare(b.id));
}

function nearest(candidates: readonly NavItem[], start: number): NavItem | undefined {
  return [...candidates].sort((a, b) => Math.abs(a.start - start) - Math.abs(b.start - start) || a.start - b.start)[0];
}

function readingOrder(items: readonly NavItem[]): NavItem[] {
  return [...items].sort((a, b) => a.y - b.y || a.x - b.x || a.start - b.start || a.id.localeCompare(b.id));
}

export function moveFocus(items: readonly NavItem[], currentId: string, key: string): string | null {
  const current = items.find((item) => item.id === currentId);
  if (!current) return null;
  const toward = directional(items, current, key);
  if (toward) return toward;
  if (key !== "ArrowRight" && key !== "ArrowDown" && key !== "ArrowLeft" && key !== "ArrowUp") return null;
  const order = readingOrder(items);
  const index = order.findIndex((item) => item.id === current.id);
  const step = key === "ArrowRight" || key === "ArrowDown" ? 1 : -1;
  return order[index + step]?.id ?? null;
}

function directional(items: readonly NavItem[], current: NavItem, key: string): string | null {
  const here = cell(items, current.x, current.y);
  const index = here.findIndex((item) => item.id === current.id);
  switch (key) {
    case "ArrowDown":
    case "ArrowUp": {
      const step = key === "ArrowDown" ? 1 : -1;
      const neighbour = here[index + step];
      if (neighbour) return neighbour.id;
      const rows = [...new Set(items.filter((item) => item.x === current.x).map((item) => item.y))].sort((a, b) => a - b);
      const next = step > 0 ? rows.find((y) => y > current.y) : [...rows].reverse().find((y) => y < current.y);
      if (next === undefined) return null;
      const cells = cell(items, current.x, next);
      return (step > 0 ? cells[0] : cells[cells.length - 1])?.id ?? null;
    }
    case "ArrowRight":
    case "ArrowLeft": {
      const columns = [...new Set(items.filter((item) => item.y === current.y).map((item) => item.x))].sort((a, b) => a - b);
      const next = key === "ArrowRight" ? columns.find((x) => x > current.x) : [...columns].reverse().find((x) => x < current.x);
      if (next === undefined) return null;
      return nearest(cell(items, next, current.y), current.start)?.id ?? null;
    }
    case "Home":
      return here[0]?.id !== current.id ? (here[0]?.id ?? null) : null;
    case "End":
      return here[here.length - 1]?.id !== current.id ? (here[here.length - 1]?.id ?? null) : null;
    default:
      return null;
  }
}

export function firstItem(items: readonly NavItem[]): string | null {
  return readingOrder(items)[0]?.id ?? null;
}
