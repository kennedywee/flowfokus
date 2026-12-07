export type SortDirection = "asc" | "desc";
export interface SortState {
  column: string;
  direction: SortDirection;
}

export function nextSort(current: SortState | null, column: string): SortState {
  if (current?.column === column) return { column, direction: current.direction === "asc" ? "desc" : "asc" };
  return { column, direction: "asc" };
}

export function ariaSort(current: SortState | null, column: string): "ascending" | "descending" | undefined {
  if (current?.column !== column) return undefined;
  return current.direction === "asc" ? "ascending" : "descending";
}

export type BandPosition = "alone" | "first" | "middle" | "last";

export function bandPositions(selected: readonly boolean[]): (BandPosition | null)[] {
  return selected.map((on, index) => {
    if (!on) return null;
    const above = index > 0 && selected[index - 1];
    const below = index < selected.length - 1 && selected[index + 1];
    if (above && below) return "middle";
    if (above) return "last";
    if (below) return "first";
    return "alone";
  });
}

export function selectionState(chosen: number, total: number): { checked: boolean; indeterminate: boolean } {
  if (total === 0 || chosen === 0) return { checked: false, indeterminate: false };
  if (chosen >= total) return { checked: true, indeterminate: false };
  return { checked: false, indeterminate: true };
}

export function selectedLabel(count: number): string {
  return `${count} selected`;
}

export function toggleId(ids: ReadonlySet<string>, id: string, on = !ids.has(id)): Set<string> {
  const next = new Set(ids);
  if (on) next.add(id);
  else next.delete(id);
  return next;
}

export function rangeIds(order: readonly string[], anchor: string, target: string): string[] {
  const from = order.indexOf(anchor);
  const to = order.indexOf(target);
  if (from < 0 || to < 0) return [target];
  return order.slice(Math.min(from, to), Math.max(from, to) + 1);
}

export interface ActiveFilter {
  field: string;
  values: readonly string[];
  negated?: boolean;
}

export type FilterOperator = "is" | "is not" | "is any of" | "is none of";

export function filterOperator(filter: Pick<ActiveFilter, "values" | "negated">): FilterOperator {
  const many = filter.values.length > 1;
  if (filter.negated) return many ? "is none of" : "is not";
  return many ? "is any of" : "is";
}

export function toggleOperator<F extends ActiveFilter>(filter: F): F {
  return { ...filter, negated: !filter.negated };
}

export function matchesFilter(filter: ActiveFilter, value: string): boolean {
  const hit = filter.values.includes(value);
  return filter.negated ? !hit : hit;
}

export function withValue(filter: ActiveFilter | undefined, field: string, value: string, on: boolean): ActiveFilter | null {
  const values = new Set(filter?.values ?? []);
  if (on) values.add(value);
  else values.delete(value);
  if (values.size === 0) return null;
  return { field, values: [...values], negated: filter?.negated };
}

export function splitEvents<T>(events: readonly T[], visible: number): { shown: T[]; hidden: number } {
  const shown = events.slice(0, Math.max(0, visible));
  return { shown, hidden: events.length - shown.length };
}

export function earlierLabel(hidden: number): string {
  return `Show ${hidden} earlier ${hidden === 1 ? "event" : "events"}`;
}

export type ActivityFilter = "all" | "comments" | "activity";

export function filterFeed<T extends { kind: "event" | "comment" }>(items: readonly T[], filter: ActivityFilter): T[] {
  if (filter === "all") return [...items];
  return items.filter((item) => (filter === "comments" ? item.kind === "comment" : item.kind === "event"));
}

export type CreditTone = "ok" | "low";

export function creditTone(left: number): CreditTone {
  return left <= 2 ? "low" : "ok";
}

export function pieSlice(fraction: number, radius = 4, center = 8): string {
  const part = Math.min(1, Math.max(0, fraction));
  if (part === 0) return "";
  // WHY: Clamp slightly below 1 so SVG arc paths do not collapse on themselves and draw nothing.
  if (part >= 0.999) return `M${center} ${center - radius}A${radius} ${radius} 0 1 1 ${center - 0.001} ${center - radius}Z`;
  const angle = part * 2 * Math.PI;
  const x = round(center + radius * Math.sin(angle));
  const y = round(center - radius * Math.cos(angle));
  const large = part > 0.5 ? 1 : 0;
  return `M${center} ${center}V${center - radius}A${radius} ${radius} 0 ${large} 1 ${x} ${y}Z`;
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}

export type SpotKind = "booked" | "open" | "full" | "past";

export function spotKinds(capacity: number, booked: number, state: "upcoming" | "past" = "upcoming"): SpotKind[] {
  const total = Math.max(0, Math.floor(capacity));
  const taken = Math.min(total, Math.max(0, Math.floor(booked)));
  const full = total > 0 && taken >= total;
  return Array.from({ length: total }, (_, index) => {
    if (index >= taken) return "open";
    if (state === "past") return "past";
    return full ? "full" : "booked";
  });
}

export function scaleSpots(capacity: number, booked: number, max: number): { capacity: number; booked: number } {
  const total = Math.max(0, Math.floor(capacity));
  const taken = Math.min(total, Math.max(0, Math.floor(booked)));
  if (total <= max) return { capacity: total, booked: taken };
  if (taken === 0) return { capacity: max, booked: 0 };
  if (taken >= total) return { capacity: max, booked: max };
  return { capacity: max, booked: Math.min(max - 1, Math.max(1, Math.round((taken / total) * max))) };
}

export function mixShares(counts: readonly number[]): number[] {
  const total = counts.reduce((sum, count) => sum + Math.max(0, count), 0);
  if (total === 0) return counts.map(() => 0);
  return counts.map((count) => Math.round((Math.max(0, count) / total) * 100));
}
