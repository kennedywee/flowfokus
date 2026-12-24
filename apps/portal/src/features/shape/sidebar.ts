import type { Schemas } from "@flowfokus/api";
import type { IconName } from "@/components/ui/icon";
import { PAGES } from "../../lib/pages";
import { APP_ICON } from "../apps/facts";

export type Group = Schemas["AppSidebarGroup"];
type Item = Schemas["AppSidebarItem"];
type Organization = Pick<Schemas["StaffOrganization"], "apps" | "sidebar">;

export const MAX_NAME = 40;
export const MAX_GROUPS = 6;
const MAX_ITEMS = 15;

export interface ShapeRow {
  key: string;
  label: string;
  usual: string | null;
  icon: IconName;
  item: Item;
}

const keyOf = ({ page, app_page: slug }: Item) => (slug === undefined ? `/${page}` : `own/${slug}`);

const toItem = (path: string): Item => ({ page: path.slice(1) as NonNullable<Item["page"]> });

const usualItems = (group: string) => PAGES.filter((page) => page.group === group).map(({ path }) => toItem(path));

export const shapeGroups = ({ sidebar }: Organization): Group[] =>
  sidebar?.groups ?? [
    { items: usualItems("Desk") },
    { label: "Catalog", items: usualItems("Catalog") },
    { label: "Customize", items: usualItems("Customize") },
  ];

const ownPages = ({ apps = [], sidebar }: Organization) => apps.find(({ slug }) => slug === sidebar?.app);

export function toRow(item: Item, organization: Organization): ShapeRow | null {
  const key = keyOf(item);
  const page = PAGES.find(({ path }) => path === key);
  if (page) return { key, item, icon: page.icon, usual: page.label, label: item.label ?? page.label };
  const own = ownPages(organization);
  const found = own?.pages.find(({ slug }) => slug === item.app_page);
  return own && found ? { key, item, icon: APP_ICON[own.icon], usual: null, label: found.title } : null;
}

export function hiddenRows(groups: readonly Group[], organization: Organization): ShapeRow[] {
  const shown = new Set(groups.flatMap(({ items }) => items.map(keyOf)));
  const every: Item[] = [...(ownPages(organization)?.pages ?? []).map(({ slug }): Item => ({ app_page: slug })), ...PAGES.map(({ path }) => toItem(path))];
  return every.flatMap((item) => (shown.has(keyOf(item)) ? [] : (toRow(item, organization) ?? [])));
}

const withoutEmpty = (groups: readonly Group[]) => groups.filter(({ items }) => items.length > 0);

const take = (groups: readonly Group[], key: string): Group[] => groups.map((group) => ({ ...group, items: group.items.filter((item) => keyOf(item) !== key) }));

export function hideItem(groups: readonly Group[], key: string): Group[] | null {
  const left = withoutEmpty(take(groups, key));
  return left.length > 0 ? left : null;
}

export function placeItem(groups: readonly Group[], item: Item, { group: target, before }: { group: number; before: string | null }): Group[] | null {
  const key = keyOf(item);
  if (before === key) return null;
  const left = take(groups, key);
  if (target === left.length) return left.length < MAX_GROUPS ? withoutEmpty([...left, { label: "New group", items: [item] }]) : null;
  const next = left.map((group, index) => {
    if (index !== target) return group;
    const found = group.items.findIndex((other) => keyOf(other) === before);
    const at = found < 0 ? group.items.length : found;
    return { ...group, items: [...group.items.slice(0, at), item, ...group.items.slice(at)] };
  });
  if (next.some(({ items }) => items.length > MAX_ITEMS)) return null;
  return JSON.stringify(next) === JSON.stringify(groups) ? null : withoutEmpty(next);
}

export function stepItem(groups: readonly Group[], key: string, by: -1 | 1): Group[] | null {
  const group = groups.findIndex(({ items }) => items.some((item) => keyOf(item) === key));
  const items = groups[group]?.items ?? [];
  const at = items.findIndex((item) => keyOf(item) === key);
  const item = items[at];
  if (!item) return null;
  const inside = at + by >= 0 && at + by < items.length;
  if (inside) {
    const after = items[by === -1 ? at - 1 : at + 2];
    return placeItem(groups, item, { group, before: after ? keyOf(after) : null });
  }
  const neighbour = groups[group + by];
  if (!neighbour) return null;
  const first = by === 1 ? neighbour.items[0] : undefined;
  return placeItem(groups, item, { group: group + by, before: first ? keyOf(first) : null });
}

export function renameItem(groups: readonly Group[], key: string, name: string): Group[] {
  const usual = PAGES.find(({ path }) => path === key)?.label;
  const label = name.trim();
  return groups.map((group) => ({
    ...group,
    items: group.items.map(({ label: _before, ...item }) => {
      if (keyOf(item) !== key) return _before === undefined ? item : { ...item, label: _before };
      return label && label !== usual ? { ...item, label } : item;
    }),
  }));
}

export function renameGroup(groups: readonly Group[], index: number, name: string): Group[] {
  const label = name.trim();
  return groups.map(({ label: before, ...group }, at) => {
    const next = at === index ? label : before;
    return next ? { label: next, ...group } : group;
  });
}
