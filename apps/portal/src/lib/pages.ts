import type { Permission } from "@flowfokus/api";
import type { IconName } from "@/components/ui/icon";

export type PagePath = "/$org/calendar" | "/$org/members" | "/$org/sales" | "/$org/programs" | "/$org/products" | "/$org/forms" | "/$org/metaobjects" | "/$org/apps" | "/$org/automations";

export type Page = {
  label: string;
  icon: IconName;
  to: PagePath;
  path: string;
  permission: Permission;
};

export const PAGES: readonly Page[] = [
  { label: "Calendar", icon: "schedule", to: "/$org/calendar", path: "/calendar", permission: "programs:read" },
  { label: "Members", icon: "members", to: "/$org/members", path: "/members", permission: "members:read" },
  { label: "Sales", icon: "sales", to: "/$org/sales", path: "/sales", permission: "purchases:read" },
  { label: "Programs", icon: "programs", to: "/$org/programs", path: "/programs", permission: "programs:read" },
  { label: "Products", icon: "products", to: "/$org/products", path: "/products", permission: "products:read" },
  { label: "Forms", icon: "customItem", to: "/$org/forms", path: "/forms", permission: "members:read" },
  { label: "Metaobjects", icon: "display", to: "/$org/metaobjects", path: "/metaobjects", permission: "members:read" },
  { label: "Apps", icon: "developer", to: "/$org/apps", path: "/apps", permission: "settings:manage" },
  { label: "Automations", icon: "activity", to: "/$org/automations", path: "/automations", permission: "settings:manage" },
];

export function readablePages(permissions: readonly Permission[]): Page[] {
  return PAGES.filter((page) => permissions.includes(page.permission));
}

export function startPage(permissions: readonly Permission[]): Page | null {
  return readablePages(permissions)[0] ?? null;
}
