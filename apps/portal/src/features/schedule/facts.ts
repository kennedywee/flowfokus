import type { Schemas } from "@flowfokus/api";
import { formatMoney } from "../../lib/format";
import { createIdempotencyKey } from "../../lib/idempotency";

export function clockTime(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso));
}

type Occurrence = Schemas["Occurrence"];
type Entry = Schemas["ScheduleEntry"];
type Booking = Schemas["Booking"];

const MAX_SPOTS = 10;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function readPrograms(value: string | undefined): string[] {
  if (!value) return [];
  return [...new Set(value.split(",").filter((id) => UUID.test(id)))];
}

export function missingFormsText(forms: readonly string[]): string {
  return forms.length > 2 ? `${forms.length} forms missing` : `${forms.join(", ")} missing`;
}

export function dayKey(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, dateStyle: "short" }).format(new Date(iso));
}

export function shiftDay(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function dayParts(day: string, options: Intl.DateTimeFormatOptions): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", ...options }).format(new Date(`${day}T00:00:00Z`));
}

export function sessionCount(count: number): string {
  return count === 1 ? "1 session" : `${count} sessions`;
}

export function clockRange(startsAt: string, endsAt: string, timeZone: string): string {
  return `${clockTime(startsAt, timeZone)} – ${clockTime(endsAt, timeZone)}`;
}

export function lengthLabel(startsAt: string, endsAt: string): string {
  const minutes = Math.max(0, Math.round((new Date(endsAt).getTime() - new Date(startsAt).getTime()) / 60000));
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (!hours) return `${rest} min`;
  return rest ? `${hours} h ${rest} min` : `${hours} h`;
}

export function sessionName(startsAt: string, timeZone: string): string {
  const day = new Intl.DateTimeFormat("en-GB", { timeZone, weekday: "short", day: "numeric", month: "short" })
    .format(new Date(startsAt))
    .replace(",", "");
  return `${day}, ${clockTime(startsAt, timeZone)}`;
}

export function sessionTitle(startsAt: string, endsAt: string, timeZone: string): string {
  return `${sessionName(startsAt, timeZone)} – ${clockTime(endsAt, timeZone)}`;
}

export function shortDay(iso: string, timeZone: string, now: Date = new Date()): string {
  const day = dayKey(iso, timeZone);
  const today = dayKey(now.toISOString(), timeZone);
  if (day === today) return "Today";
  if (day === shiftDay(today, -1)) return "Yesterday";
  return dayParts(day, { day: "numeric", month: "short" });
}

export type SessionState = "cancelled" | "ended" | "full" | "open";

export function sessionState(occurrence: Occurrence, now: Date = new Date()): SessionState {
  if (occurrence.cancelled_at) return "cancelled";
  if (new Date(occurrence.ends_at) <= now) return "ended";
  if (occurrence.spots_left === 0) return "full";
  return "open";
}

function bookedText(occurrence: Pick<Occurrence, "spots_taken" | "capacity">): string {
  return `${occurrence.spots_taken} of ${occurrence.capacity} booked`;
}

export function sessionStatusText(occurrence: Occurrence, now: Date = new Date()): string {
  switch (sessionState(occurrence, now)) {
    case "cancelled":
      return "Cancelled";
    case "ended":
      return "Ended";
    case "full":
      return "Full";
    case "open":
      return bookedText(occurrence);
  }
}

export function capacityText(occurrence: Occurrence, now: Date = new Date()): string {
  const spots = occurrence.capacity === 1 ? "1 spot" : `${occurrence.capacity} spots`;
  const state = sessionState(occurrence, now);
  return state === "full" || state === "ended" ? `${spots} · ${occurrence.spots_taken} booked` : spots;
}

export function atLocation(entries: Entry[], locationId: string | null): Entry[] {
  return locationId ? entries.filter((entry) => entry.program.location_id === locationId) : entries;
}

export interface ProgramCount {
  id: string;
  name: string;
  count: number;
}

export function programCounts(entries: Entry[]): ProgramCount[] {
  const counts = new Map<string, ProgramCount>();
  for (const entry of entries) {
    const found = counts.get(entry.program.id);
    if (found) found.count += 1;
    else counts.set(entry.program.id, { id: entry.program.id, name: entry.program.name, count: 1 });
  }
  return [...counts.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export function filterPrograms(entries: Entry[], programIds: string[]): Entry[] {
  if (!programIds.length) return entries;
  const chosen = new Set(programIds);
  return entries.filter((entry) => chosen.has(entry.program.id));
}

export type BookingGroup = "not_marked" | "attended" | "cancelled";

export function bookingGroup(status: Schemas["BookingStatus"]): BookingGroup {
  if (status === "attended") return "attended";
  if (status === "cancelled" || status === "expired") return "cancelled";
  return "not_marked";
}

export function groupBookings(bookings: Booking[]): Record<BookingGroup, Booking[]> {
  const groups: Record<BookingGroup, Booking[]> = { not_marked: [], attended: [], cancelled: [] };
  for (const booking of bookings) groups[bookingGroup(booking.status)].push(booking);
  return groups;
}

export function holderNote(booking: Booking): string | null {
  if (!booking.member) return `Guest of ${booking.holder.name}`;
  return booking.holder.id === booking.member.id ? null : `Booked by ${booking.holder.name}`;
}

export function cancelNote(booking: Booking, sessionReason: string | null): string | null {
  if (booking.status === "expired") return "Hold expired, payment not received";
  if (booking.status !== "cancelled") return null;
  const parts: string[] = [];
  if (booking.cancel_reason && booking.cancel_reason !== sessionReason) parts.push(booking.cancel_reason);
  if (booking.use_returned) parts.push("Credit returned");
  else if (booking.source === "ticket") parts.push("Refund from the sale");
  else parts.push("Booking cancelled");
  return parts.join(" · ");
}

export function rightLabel(booking: Booking): string {
  return booking.entitlement?.name ?? (booking.source === "ticket" ? "Ticket" : "No pass");
}

export function bookingDay(booking: Booking): string | null {
  if (booking.status === "cancelled" || booking.status === "expired") return booking.cancelled_at ?? booking.confirmed_at;
  return booking.confirmed_at;
}

export function rightDetail(right: Pick<Schemas["Entitlement"], "remaining" | "ends_at">, timeZone: string): string {
  const until = new Intl.DateTimeFormat("en-GB", { timeZone, day: "numeric", month: "short" }).format(new Date(right.ends_at));
  return `${right.remaining === null ? "Unlimited" : `${right.remaining} left`} · until ${until}`;
}

export function ticketPriceText(price: Pick<Schemas["Price"], "amount_minor" | "currency">, count: number): string {
  const each = formatMoney(price.amount_minor, price.currency);
  return count > 1 ? `${count} × ${each} = ${formatMoney(price.amount_minor * count, price.currency)}` : each;
}

export function sellLabel(price: Pick<Schemas["Price"], "label" | "amount_minor" | "currency">, count: number): string {
  const total = formatMoney(price.amount_minor * count, price.currency);
  return count > 1 ? `Sell ${count} × ${price.label} · ${total}` : `Sell ${price.label} · ${total}`;
}

export function spotChoices(spotsLeft: number): number {
  return Math.max(1, Math.min(MAX_SPOTS, spotsLeft));
}

export interface Spot {
  kind: "member" | "guest";
  memberId: string;
  name: string;
  email: string;
}

export function resizeSpots(spots: Spot[], count: number, buyerId: string): Spot[] {
  const base = spots.length ? spots : [{ kind: "member" as const, memberId: buyerId, name: "", email: "" }];
  return Array.from({ length: count }, (_, index) => base[index] ?? { kind: "guest" as const, memberId: "", name: "", email: "" });
}

export function missingSpot(spots: Spot[]): number {
  if (spots.length < 2) return -1;
  return spots.findIndex((spot) => (spot.kind === "member" ? !spot.memberId : !spot.name.trim()));
}

export function ticketAttendees(spots: Spot[]): Schemas["AttendeeInput"][] | undefined {
  if (spots.length < 2) return undefined;
  return spots.map((spot) =>
    spot.kind === "member" ? { member_id: spot.memberId } : { guest_name: spot.name.trim(), guest_email: spot.email.trim() || null },
  );
}

export interface SaleAttempt {
  signature: string;
  key: string;
}

export function saleAttempt(request: unknown, previous: SaleAttempt | null, newKey: () => string = createIdempotencyKey): SaleAttempt {
  const signature = JSON.stringify(request);
  return previous && previous.signature === signature ? previous : { signature, key: newKey() };
}

export function timesByHost(times: readonly Schemas["OpenTime"][], firstHostId?: string) {
  const hosts = new Map<string, { host: Schemas["ProgramHost"]; times: Schemas["OpenTime"][] }>();
  for (const time of times) {
    const found = hosts.get(time.host.id);
    if (found) found.times.push(time);
    else hosts.set(time.host.id, { host: time.host, times: [time] });
  }
  return [...hosts.values()].sort(
    (a, b) => Number(b.host.id === firstHostId) - Number(a.host.id === firstHostId) || a.host.name.localeCompare(b.host.name),
  );
}
