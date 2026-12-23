import type { Permission } from "@flowfokus/api";
import type { IconName } from "@/components/ui/icon";

export type ActionsReserveSize = "icon" | "button" | "pair" | "wide" | "triple";

export type ActionsReserve =
  | ActionsReserveSize
  | ((loaderData: unknown, permissions: readonly Permission[]) => ActionsReserveSize | undefined);

export interface TopbarLink {
  label: string;
  to: "/$org/sales/new" | "/$org/members/new" | "/$org/programs/new" | "/$org/products/new" | "/$org/apps/new" | "/$org/forms/new" | "/$org/metaobjects/new" | "/$org/programs";
  permissions?: readonly Permission[];
  shortcut?: "n";
  icon?: IconName;
  variant?: "default" | "secondary";
}

export const NEW_SALE_PERMISSIONS: readonly Permission[] = ["purchases:create"];
export const NEW_MEMBER_PERMISSIONS: readonly Permission[] = ["members:create", "members:read"];
export const NEW_PROGRAM_PERMISSIONS: readonly Permission[] = ["programs:manage"];
export const NEW_PRODUCT_PERMISSIONS: readonly Permission[] = ["products:read", "products:create", "products:update"];
export const MANAGE_PERMISSIONS: readonly Permission[] = ["settings:manage"];

export function hasAllPermissions(
  granted: readonly Permission[],
  required: readonly Permission[] | undefined,
): boolean {
  return (required ?? []).every((permission) => granted.includes(permission));
}

export function resolveTopbarLink(
  link: TopbarLink | undefined,
  permissions: readonly Permission[],
): TopbarLink | undefined {
  if (!link) return undefined;
  return hasAllPermissions(permissions, link.permissions) ? link : undefined;
}

export function resolveActionsReserve(
  reserve: ActionsReserve | undefined,
  loaderData: unknown,
  permissions: readonly Permission[],
): ActionsReserveSize | undefined {
  if (!reserve) return undefined;
  return typeof reserve === "function" ? reserve(loaderData, permissions) : reserve;
}
