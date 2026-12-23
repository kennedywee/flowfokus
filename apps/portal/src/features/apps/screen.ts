import type { Schemas } from "@flowfokus/api";

export const tileActions = ({ actions }: Pick<Schemas["AppTable"], "actions">, { available_actions }: Pick<Schemas["ObjectEntry"], "available_actions">) =>
  actions.filter(({ id }) => available_actions.includes(id));

export function barShares(items: readonly { value: number }[]): number[] {
  const largest = Math.max(0, ...items.map(({ value }) => value));
  return items.map(({ value }) => (largest > 0 ? (value / largest) * 100 : 0));
}
