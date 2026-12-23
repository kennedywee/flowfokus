import type { Schemas } from "@flowfokus/api";
import { assignLanes } from "../calendar/facts";

export const tileActions = ({ actions }: Pick<Schemas["AppTable"], "actions">, { available_actions }: Pick<Schemas["ObjectEntry"], "available_actions">) =>
  actions.filter(({ id }) => available_actions.includes(id));

export function barShares(items: readonly { value: number }[]): number[] {
  const largest = Math.max(0, ...items.map(({ value }) => value));
  return items.map(({ value }) => (largest > 0 ? (value / largest) * 100 : 0));
}

// WHY: A shorter item would be too small to click. A longer minimum would make back-to-back items look double-booked.
const MIN_MINUTES = 15;

const minutesOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));

export function placeTimeline({ from, to, columns }: Pick<Schemas["AppScreenTimeline"], "from" | "to" | "columns">) {
  const placed = columns.map(({ title, items }) => {
    const spans = items
      .map((item) => {
        const end = Math.min(24 * 60, Math.max(minutesOf(item.end), minutesOf(item.start) + MIN_MINUTES));
        return { item, start: Math.min(minutesOf(item.start), end - MIN_MINUTES), end, lane: 0, lanes: 1 };
      })
      .sort((a, b) => a.start - b.start);
    assignLanes(spans);
    return { title, items: spans };
  });
  const all = placed.flatMap(({ items }) => items);
  return {
    start: Math.floor(Math.min(minutesOf(from), ...all.map(({ start }) => start)) / 60),
    end: Math.ceil(Math.max(minutesOf(to), ...all.map(({ end }) => end)) / 60),
    columns: placed,
  };
}
