import { readFileSync } from "node:fs";
import { describe, expect, test } from "bun:test";
import type { Permission } from "@flowfokus/api";
import {
  NEW_MEMBER_PERMISSIONS,
  NEW_PRODUCT_PERMISSIONS,
  NEW_PROGRAM_PERMISSIONS,
  NEW_SALE_PERMISSIONS,
  hasAllPermissions,
  resolveActionsReserve,
  resolveTopbarLink,
  type TopbarLink,
} from "./topbar-actions";

describe("topbar actions", () => {
  const newSale: TopbarLink = {
    label: "New sale",
    to: "/$org/sales/new",
    permissions: NEW_SALE_PERMISSIONS,
    shortcut: "n",
  };

  test("returns the topbar link only when every required permission is granted", () => {
    expect(resolveTopbarLink(newSale, ["purchases:read"])).toBeUndefined();
    expect(resolveTopbarLink(newSale, ["purchases:read", "purchases:create"])).toEqual(newSale);
  });

  test("returns links with no permission requirement for any role", () => {
    const programs: TopbarLink = { label: "Programs", to: "/$org/programs", icon: "programs", variant: "secondary" };
    expect(resolveTopbarLink(programs, [])).toEqual(programs);
    expect(resolveTopbarLink(undefined, ["purchases:create"])).toBeUndefined();
  });

  test("checks all permissions for multi-permission create flows", () => {
    expect(hasAllPermissions(["members:create"], NEW_MEMBER_PERMISSIONS)).toBe(false);
    expect(hasAllPermissions(["members:create", "members:read"], NEW_MEMBER_PERMISSIONS)).toBe(true);
    expect(hasAllPermissions(["products:read", "products:create"], NEW_PRODUCT_PERMISSIONS)).toBe(false);
    expect(hasAllPermissions(["products:read", "products:create", "products:update"], NEW_PRODUCT_PERMISSIONS)).toBe(true);
    expect(hasAllPermissions(["programs:manage"], NEW_PROGRAM_PERMISSIONS)).toBe(true);
  });

  test("evaluates static and function actionsReserve with loader data and permissions", () => {
    const saleReserve = (data: unknown, permissions: readonly Permission[]) => {
      const sale = data as { voided: boolean };
      if (sale.voided) return undefined;
      return permissions.includes("purchases:void") ? "icon" : undefined;
    };

    expect(resolveActionsReserve("button", null, [])).toBe("button");
    expect(resolveActionsReserve(saleReserve, { voided: false }, ["purchases:void"])).toBe("icon");
    expect(resolveActionsReserve(saleReserve, { voided: false }, ["purchases:read"])).toBeUndefined();
    expect(resolveActionsReserve(saleReserve, { voided: true }, ["purchases:void"])).toBeUndefined();
  });

  test("hides the phone-only page actions after the base .page-actions flex rule", () => {
    const css = readFileSync(new URL("../styles/shell.css", import.meta.url), "utf8");
    const baseIndex = css.indexOf(".page-actions {");
    const hideIndex = css.indexOf(".page-actions.page-actions--phone {\n    display: none;");
    expect(baseIndex).toBeGreaterThan(-1);
    expect(hideIndex).toBeGreaterThan(baseIndex);
  });
});
