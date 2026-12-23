import type { Schemas } from "@flowfokus/api";
import { clockTime, dayKey, shiftDay } from "../schedule/facts";

export type Hours = Schemas["HostHours"];

export const WEEKDAYS = [
  { weekday: 1, label: "Monday" },
  { weekday: 2, label: "Tuesday" },
  { weekday: 3, label: "Wednesday" },
  { weekday: 4, label: "Thursday" },
  { weekday: 5, label: "Friday" },
  { weekday: 6, label: "Saturday" },
  { weekday: 0, label: "Sunday" },
] as const;

export function dayError(hours: readonly Hours[], weekday: number): string | undefined {
  const day = hours.filter((item) => item.weekday === weekday).sort((a, b) => a.starts_at.localeCompare(b.starts_at));
  if (day.some((item) => !item.starts_at || !item.ends_at)) return "Enter a start and an end";
  if (day.some((item) => item.ends_at <= item.starts_at)) return "The end must be after the start";
  if (day.some((item, index) => index > 0 && item.starts_at < day[index - 1]!.ends_at)) return "These hours overlap";
  return undefined;
}

export function nextHours(hours: readonly Hours[], weekday: number, locationId: string): Hours {
  const ends = hours.filter((item) => item.weekday === weekday).map((item) => item.ends_at);
  const last = ends.sort().at(-1);
  const hour = last ? Number(last.slice(0, 2)) + 1 : 9;
  const clock = (value: number) => (value > 23 ? "23:59" : `${String(value).padStart(2, "0")}:00`);
  return { location_id: locationId, weekday, starts_at: clock(hour), ends_at: last ? clock(hour + 1) : "17:00" };
}

export function sameHours(a: readonly Hours[], b: readonly Hours[]): boolean {
  const keys = (hours: readonly Hours[]) =>
    hours.map((item) => `${item.weekday} ${item.starts_at} ${item.ends_at} ${item.location_id}`).sort().join("|");
  return keys(a) === keys(b);
}

function shortDay(day: string): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short", year: "numeric" })
    .format(new Date(`${day}T00:00:00Z`))
    .replace(",", "");
}

export function timeOffText({ starts_at, ends_at }: Pick<Schemas["TimeOff"], "starts_at" | "ends_at">, timeZone: string): string {
  const [startClock, endClock] = [clockTime(starts_at, timeZone), clockTime(ends_at, timeZone)];
  const first = dayKey(starts_at, timeZone);
  if (startClock !== "00:00" || endClock !== "00:00") return `${shortDay(first)} · ${startClock} – ${endClock}`;
  const last = shiftDay(dayKey(ends_at, timeZone), -1);
  return first === last ? shortDay(first) : `${shortDay(first)} – ${shortDay(last)}`;
}
