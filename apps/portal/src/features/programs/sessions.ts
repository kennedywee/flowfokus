import type { Schemas } from "@flowfokus/api";
import { dayKey, shiftDay } from "../schedule/facts";

type Occurrence = Schemas["Occurrence"];
type Entry = Schemas["ScheduleEntry"];

export const CHART_PAST_DAYS = 7;
export const CHART_AHEAD_DAYS = 30;
export const FILL_DAYS = 28;
export const HISTORY_DAYS = 62;
export const SESSION_PREVIEW = 4;

export function programSessions(own: readonly Occurrence[], history: readonly Entry[] | null, programId: string): Occurrence[] {
  const byId = new Map<string, Occurrence>();
  for (const entry of history ?? []) {
    if (entry.program.id !== programId) continue;
    const { program: _program, ...occurrence } = entry;
    byId.set(occurrence.id, occurrence);
  }
  for (const occurrence of own) byId.set(occurrence.id, occurrence);
  return [...byId.values()].sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at) || a.id.localeCompare(b.id));
}

export function isOver(occurrence: Pick<Occurrence, "ends_at">, now: number): boolean {
  return Date.parse(occurrence.ends_at) <= now;
}

export function splitSessions(sessions: readonly Occurrence[], now: number): { upcoming: Occurrence[]; past: Occurrence[] } {
  const upcoming = sessions.filter((session) => !isOver(session, now));
  const past = sessions.filter((session) => isOver(session, now)).reverse();
  return { upcoming, past };
}

export function weekStart(day: string): string {
  const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
  return shiftDay(day, -((weekday + 6) % 7));
}

export interface SessionWeek {
  week: string;
  sessions: Occurrence[];
}

export function groupByWeek(sessions: readonly Occurrence[], timeZone: string): SessionWeek[] {
  const weeks: SessionWeek[] = [];
  for (const session of sessions) {
    const week = weekStart(dayKey(session.starts_at, timeZone));
    const last = weeks[weeks.length - 1];
    if (last?.week === week) last.sessions.push(session);
    else weeks.push({ week, sessions: [session] });
  }
  return weeks;
}

export function weekLabel(week: string): string {
  const text = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "short" }).format(new Date(`${week}T00:00:00Z`));
  return `Week of ${text}`;
}

export function spotsText(occurrence: Pick<Occurrence, "spots_taken" | "capacity" | "cancelled_at">): string {
  if (occurrence.cancelled_at) return "Cancelled";
  if (occurrence.capacity > 0 && occurrence.spots_taken >= occurrence.capacity) return "Full";
  return `${occurrence.spots_taken} of ${occurrence.capacity}`;
}

export interface FillRate {
  percent: number;
  sessions: number;
}

export function fillRate(sessions: readonly Occurrence[], now: number, timeZone: string, complete: boolean): FillRate | null {
  if (!complete) return null;
  const since = shiftDay(dayKey(new Date(now).toISOString(), timeZone), -FILL_DAYS);
  const counted = sessions.filter(
    (session) => !session.cancelled_at && isOver(session, now) && dayKey(session.ends_at, timeZone) > since && session.capacity > 0,
  );
  if (!counted.length) return null;
  const offered = counted.reduce((sum, session) => sum + session.capacity, 0);
  const taken = counted.reduce((sum, session) => sum + Math.min(session.spots_taken, session.capacity), 0);
  return { percent: Math.round((taken / offered) * 100), sessions: counted.length };
}

export interface ChartDay {
  day: string;
  sessions: Occurrence[];
}

export interface ChartTick {
  index: number;
  label: string;
}

export interface Chart {
  days: ChartDay[];
  todayIndex: number;
  ticks: ChartTick[];
  last: Occurrence | null;
  firstCancelled: string | null;
}

export function chartFor(sessions: readonly Occurrence[], now: number, timeZone: string): Chart | null {
  const today = dayKey(new Date(now).toISOString(), timeZone);
  const first = shiftDay(today, -CHART_PAST_DAYS);
  const days: ChartDay[] = Array.from({ length: CHART_PAST_DAYS + CHART_AHEAD_DAYS + 1 }, (_, index) => ({ day: shiftDay(first, index), sessions: [] }));
  const slot = new Map(days.map((day, index) => [day.day, index]));
  for (const session of sessions) {
    const index = slot.get(dayKey(session.starts_at, timeZone));
    if (index !== undefined) days[index]?.sessions.push(session);
  }
  if (!days.some((day) => day.sessions.length)) return null;
  const monday = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "short" });
  const ticks = days.flatMap((day, index) =>
    new Date(`${day.day}T00:00:00Z`).getUTCDay() === 1 ? [{ index, label: monday.format(new Date(`${day.day}T00:00:00Z`)) }] : [],
  );
  const live = sessions.filter((session) => !session.cancelled_at);
  const cancelled = days.flatMap((day) => day.sessions).find((session) => session.cancelled_at);
  return {
    days,
    todayIndex: CHART_PAST_DAYS,
    ticks,
    last: live[live.length - 1] ?? null,
    firstCancelled: cancelled?.id ?? null,
  };
}

export type WayType = "Membership" | "Pass" | "Ticket";

export interface Way {
  id: string;
  name: string;
  type: WayType;
  price: string;
  ticket?: Schemas["Price"];
}

export function waysToBook(program: Pick<Schemas["ProgramDetail"], "accepted_by" | "ticket">, format: (price: Schemas["Price"]) => string): Way[] {
  const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, "en", { sensitivity: "base" });
  const offers = [...program.accepted_by].sort(byName).map(
    (offer): Way => ({ id: offer.id, name: offer.name, type: offer.kind === "pass" ? "Pass" : "Membership", price: offer.kind === "pass" ? "1 credit" : "Included" }),
  );
  const rank = (way: Way) => (way.type === "Membership" ? 0 : 1);
  offers.sort((a, b) => rank(a) - rank(b));
  const tickets = [...(program.ticket?.prices ?? [])]
    .sort((a, b) => a.label.localeCompare(b.label, "en", { sensitivity: "base" }))
    .map((price): Way => ({ id: price.id, name: price.label, type: "Ticket", price: format(price), ticket: price }));
  return [...offers, ...tickets];
}
