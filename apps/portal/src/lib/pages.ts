import type { Permission } from "@flowfokus/api";
import type { IconName } from "@/components/ui/icon";

export type PagePath = "/$org/calendar" | "/$org/members" | "/$org/sales" | "/$org/programs" | "/$org/products" | "/$org/forms" | "/$org/metaobjects" | "/$org/apps" | "/$org/automations" | "/$org/assistant";

export type PageGroup = "Assistant" | "Desk" | "Catalog" | "Customize";

export type Page = {
  group: PageGroup;
  label: string;
  icon: IconName;
  to: PagePath;
  path: string;
  permission: Permission;
};

export const PAGES: readonly Page[] = [
  { group: "Desk", label: "Calendar", icon: "schedule", to: "/$org/calendar", path: "/calendar", permission: "programs:read" },
  { group: "Desk", label: "Members", icon: "members", to: "/$org/members", path: "/members", permission: "members:read" },
  { group: "Desk", label: "Sales", icon: "sales", to: "/$org/sales", path: "/sales", permission: "purchases:read" },
  { group: "Catalog", label: "Programs", icon: "programs", to: "/$org/programs", path: "/programs", permission: "programs:read" },
  { group: "Catalog", label: "Products", icon: "products", to: "/$org/products", path: "/products", permission: "products:read" },
  { group: "Customize", label: "Forms", icon: "customItem", to: "/$org/forms", path: "/forms", permission: "members:read" },
  { group: "Customize", label: "Metaobjects", icon: "display", to: "/$org/metaobjects", path: "/metaobjects", permission: "members:read" },
  { group: "Customize", label: "Apps", icon: "developer", to: "/$org/apps", path: "/apps", permission: "settings:manage" },
  { group: "Customize", label: "Automations", icon: "activity", to: "/$org/automations", path: "/automations", permission: "settings:manage" },
];

export const ASSISTANT_PAGE: Page = {
  group: "Assistant",
  label: "Assistant",
  icon: "send",
  to: "/$org/assistant",
  path: "/assistant",
  permission: "settings:manage",
};

export function readablePages(permissions: readonly Permission[], pages: readonly Page[] = PAGES): Page[] {
  return pages.filter((page) => permissions.includes(page.permission));
}

export function pageGroups(permissions: readonly Permission[]): { label: PageGroup; pages: Page[] }[] {
  const readable = readablePages(permissions);
  return (["Desk", "Catalog", "Customize"] as const)
    .map((label) => ({ label, pages: readable.filter((page) => page.group === label) }))
    .filter(({ pages }) => pages.length > 0);
}
