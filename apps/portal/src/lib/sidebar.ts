import type { Permission, Schemas } from "@flowfokus/api";
import { ASSISTANT_PAGE, type Page, PAGES, pageGroups, readablePages } from "./pages";

type AppNav = NonNullable<Schemas["StaffOrganization"]["apps"]>[number];
type Organization = Pick<Schemas["StaffOrganization"], "apps" | "sidebar"> & { actor: { permissions: readonly Permission[] } };

export type NavItem = { key: string; label: string; path: string } & ({ page: Page } | { app: AppNav; pageSlug: string });

export interface NavGroup {
  label: string;
  hideLabel: boolean;
  items: NavItem[];
}

const toItem = (page: Page): NavItem => ({ key: page.to, label: page.label, path: page.path, page });

export const assistantItem = ({ actor }: Organization): NavItem | null =>
  actor.permissions.includes(ASSISTANT_PAGE.permission) ? toItem(ASSISTANT_PAGE) : null;

const toAppItem = (app: AppNav, { slug, title }: AppNav["pages"][number]): NavItem => ({
  key: `${app.slug}/${slug}`,
  label: title,
  path: `/apps/${app.slug}/${slug}`,
  app,
  pageSlug: slug,
});

const readableApps = ({ apps, actor }: Organization): AppNav[] => (actor.permissions.includes("members:read") ? (apps ?? []) : []);

export const appItems = (organization: Organization): NavItem[] =>
  readableApps(organization).flatMap((app) => app.pages.map((page) => toAppItem(app, page)));

export function namedPages({ sidebar }: Pick<Organization, "sidebar">): Page[] {
  const names = new Map<string, string>((sidebar?.groups ?? []).flatMap(({ items }) => items.flatMap(({ page, label }) => (page && label ? [[`/${page}`, label] as const] : []))));
  return PAGES.map((page) => ({ ...page, label: names.get(page.path) ?? page.label }));
}

function defaultGroups(organization: Organization): NavGroup[] {
  const groups = pageGroups(organization.actor.permissions).map(
    ({ label, pages }): NavGroup => ({ label, hideLabel: label === "Desk", items: pages.map(toItem) }),
  );
  const items = appItems(organization);
  if (items.length === 0) return groups;
  const at = groups.findIndex(({ label }) => label === "Customize");
  const cut = at < 0 ? groups.length : at;
  return [...groups.slice(0, cut), { label: "Your apps", hideLabel: false, items }, ...groups.slice(cut)];
}

export function sidebarGroups(organization: Organization): NavGroup[] {
  const { sidebar, actor } = organization;
  if (!sidebar) return defaultGroups(organization);
  const allowed = readablePages(actor.permissions, namedPages(organization));
  const apps = readableApps(organization);
  const owner = apps.find(({ slug }) => slug === sidebar.app);
  const groups = sidebar.groups.map(({ label, items }, index): NavGroup => ({
    label: label ?? (index === 0 ? "Main" : `Group ${index + 1}`),
    hideLabel: label === undefined,
    items: items.flatMap(({ page, app_page: slug }) => {
      const known = page && allowed.find(({ path }) => path === `/${page}`);
      if (known) return [toItem(known)];
      const own = owner?.pages.find((candidate) => candidate.slug === slug);
      return owner && own ? [toAppItem(owner, own)] : [];
    }),
  }));
  const others = apps.filter(({ slug }) => slug !== sidebar.app).flatMap((app) => app.pages.map((page) => toAppItem(app, page)));
  const shown = new Set(groups.flatMap(({ items }) => items.map(({ key }) => key)));
  // WHY: The person who manages apps must always find the way back to the app that set the sidebar.
  const manage = allowed.filter(({ to }) => to === "/$org/apps" && !shown.has(to)).map(toItem);
  return [
    ...groups,
    { label: "Your apps", hideLabel: false, items: others },
    { label: "Customize", hideLabel: false, items: manage },
  ].filter(({ items }) => items.length > 0);
}

const MAX_TABS = 3;

export function tabItems(organization: Organization): NavItem[] {
  const items = sidebarGroups(organization).flatMap((group) => group.items);
  if (organization.sidebar) return items.slice(0, MAX_TABS);
  const usual = new Set(PAGES.slice(0, MAX_TABS).map(({ path }) => path));
  return items.filter(({ path }) => usual.has(path));
}

export const startItem = (organization: Organization): NavItem | null =>
  sidebarGroups(organization)[0]?.items[0] ?? readablePages(organization.actor.permissions).map(toItem)[0] ?? null;
