import type { Schemas } from "@flowfokus/api";
import { clockTime } from "./facts";
import { dayKey, shortDay } from "./facts";

type Roster = Schemas["Roster"];
type Booking = Schemas["Booking"];

const MINUTE = 60_000;

// WHY: Round up to the next minute so one second before start reads 1 min instead of 0 min.
export function spanText(ms: number): string {
  const minutes = Math.max(1, Math.ceil(ms / MINUTE));
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return minutes % 60 ? `${hours} h ${minutes % 60} min` : `${hours} h`;
  const days = Math.floor(hours / 24);
  return hours % 24 ? `${days} d ${hours % 24} h` : `${days} d`;
}

export function clockStat(roster: Pick<Roster, "starts_at" | "ends_at" | "cancelled_at">, now: number): { label: string; value: string } | null {
  if (roster.cancelled_at) return null;
  const starts = Date.parse(roster.starts_at);
  const ends = Date.parse(roster.ends_at);
  if (now < starts) return { label: "Starts in", value: spanText(starts - now) };
  if (now < ends) return { label: "Ends in", value: spanText(ends - now) };
  return { label: "Ended", value: `${spanText(now - ends)} ago` };
}

export interface Arrival {
  id: string;
  name: string;
  at: number;
}

export function arrivals(bookings: readonly Booking[]): Arrival[] {
  return bookings
    .filter((booking) => booking.status === "attended" && booking.attended_at)
    .map((booking) => ({ id: booking.id, name: booking.attendee_name, at: Date.parse(booking.attended_at as string) }))
    .sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));
}

const EARLY = 3 * 60 * MINUTE;
const LATE = 60 * MINUTE;

// WHY: Cap early check-ins at 3h before start so multi-day early check-ins do not compress the session axis into a sliver.
export function onRibbon(here: readonly Arrival[], roster: Pick<Roster, "starts_at" | "ends_at">): Arrival[] {
  const from = Date.parse(roster.starts_at) - EARLY;
  const to = Date.parse(roster.ends_at) + LATE;
  return here.filter((arrival) => arrival.at >= from && arrival.at <= to);
}

export interface ArrivalCounts {
  here: number;
  waiting: number;
  open: number;
}

export function arrivalCounts(roster: Pick<Roster, "bookings" | "spots_left">): ArrivalCounts {
  let here = 0;
  let waiting = 0;
  for (const booking of roster.bookings) {
    if (booking.status === "attended") here += 1;
    else if (booking.status === "confirmed" || booking.status === "held") waiting += 1;
  }
  return { here, waiting, open: roster.spots_left };
}

export function ribbonText(counts: ArrivalCounts, over: boolean): { waiting: string; rest: string } {
  const spots = `${counts.open} ${counts.open === 1 ? "spot" : "spots"} open`;
  if (over) return { waiting: String(counts.waiting), rest: ` not checked in, ${spots}` };
  return { waiting: String(counts.waiting), rest: ` to arrive, ${spots}` };
}

export interface Axis {
  start: number;
  end: number;
  ticks: { at: number; label: string }[];
}

function offsetAt(at: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    second: "numeric",
  }).formatToParts(at);
  const part = (type: string) => Number(parts.find((item) => item.type === type)?.value);
  const wall = Date.UTC(part("year"), part("month") - 1, part("day"), part("hour"), part("minute"), part("second"));
  return wall - Math.floor(at / 1000) * 1000;
}

function stepFor(span: number): number {
  if (span <= 150 * MINUTE) return 30 * MINUTE;
  if (span <= 6 * 60 * MINUTE) return 60 * MINUTE;
  return 180 * MINUTE;
}

export function axisFor(roster: Pick<Roster, "starts_at" | "ends_at">, here: readonly Arrival[], timeZone: string): Axis {
  const starts = Date.parse(roster.starts_at);
  const ends = Date.parse(roster.ends_at);
  const first = here[0]?.at ?? Infinity;
  const last = here[here.length - 1]?.at ?? -Infinity;
  const start = Math.min(starts - 30 * MINUTE, first - 5 * MINUTE);
  const end = Math.max(ends, last + 5 * MINUTE);
  const step = stepFor(end - start);
  const offset = offsetAt(starts, timeZone);
  const ticks: Axis["ticks"] = [];
  for (let at = Math.ceil((start + offset) / step) * step - offset; at <= end; at += step) {
    ticks.push({ at, label: clockTime(new Date(at).toISOString(), timeZone) });
  }
  return { start, end, ticks };
}

export function axisPosition(at: number, axis: Pick<Axis, "start" | "end">): number {
  return Math.min(1, Math.max(0, (at - axis.start) / (axis.end - axis.start)));
}

export interface Placed {
  id: string;
  x: number;
  lane: number;
}

export function placeAvatars(items: readonly { id: string; x: number }[], width: number, lanes: number): Placed[] {
  const right: number[] = [];
  const placed: Placed[] = [];
  for (const item of [...items].sort((a, b) => a.x - b.x)) {
    let lane = right.findIndex((edge) => item.x - width / 2 >= edge);
    if (lane === -1) lane = right.length;
    if (lane >= lanes) continue;
    right[lane] = item.x + width / 2;
    placed.push({ id: item.id, x: item.x, lane });
  }
  return placed;
}

export function arrivedText(attendedAt: string, timeZone: string, now: number): string {
  const clock = clockTime(attendedAt, timeZone);
  if (dayKey(attendedAt, timeZone) === dayKey(new Date(now).toISOString(), timeZone)) return clock;
  return `${shortDay(attendedAt, timeZone, new Date(now))} ${clock}`;
}
