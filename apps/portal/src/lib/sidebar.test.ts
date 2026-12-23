import { describe, expect, test } from "bun:test";
import type { Permission, Schemas } from "@flowfokus/api";
import { assistantItem, namedPages, sidebarGroups, startItem, tabItems } from "./sidebar";

const ALL: Permission[] = ["programs:read", "members:read", "purchases:read", "products:read", "settings:manage"];
const golf = { slug: "golf-club", name: "Golf club", icon: "location" as const, pages: [{ slug: "tee_sheet", title: "Tee sheet" }, { slug: "buggies", title: "Buggies" }] };
const lockers = { slug: "lockers", name: "Lockers", icon: "item" as const, pages: [{ slug: "lockers", title: "Lockers" }] };
const sidebar: Schemas["AppLiveSidebar"] = {
  app: "golf-club",
  groups: [
    { items: [{ app_page: "tee_sheet" }, { page: "members", label: "Golfers" }] },
    { label: "Business", items: [{ page: "sales" }, { page: "products", label: "Fees" }] },
  ],
};
const business = (permissions: Permission[] = ALL, changes: object = {}) => ({ actor: { permissions }, apps: [golf, lockers], sidebar, ...changes });
const shown = (organization: Parameters<typeof sidebarGroups>[0]) => sidebarGroups(organization).map(({ label, items }) => [label, ...items.map((item) => item.label)]);
const plain = (permissions: Permission[], apps = [golf]) => ({ actor: { permissions }, apps });

describe("the sidebar of a business", () => {
  test("shows the groups and names of its app, then the other apps, and always the way to the apps", () => {
    expect(shown(business())).toEqual([
      ["Main", "Tee sheet", "Golfers"],
      ["Business", "Sales", "Fees"],
      ["Your apps", "Lockers"],
      ["Customize", "Apps"],
    ]);
  });

  test("hides what the role cannot read, and groups that are empty then", () => {
    expect(shown(business(["products:read"]))).toEqual([["Business", "Fees"]]);
    expect(shown(business(["members:read"]))).toEqual([["Main", "Tee sheet", "Golfers"], ["Your apps", "Lockers"]]);
  });

  test("leaves out a page that the app no longer has", () => {
    expect(shown(business(ALL, { apps: [{ ...golf, pages: [] }] }))[0]).toEqual(["Main", "Golfers"]);
  });

  test("keeps the usual pages without one, with the apps before Customize", () => {
    expect(shown(plain(ALL)).map(([label]) => label)).toEqual(["Desk", "Catalog", "Your apps", "Customize"]);
    expect(shown(plain(["purchases:read"]))).toEqual([["Desk", "Sales"]]);
  });

  test("gives its names to the built-in pages", () => {
    const names = namedPages(business()).map(({ label }) => label);
    expect(names).toContain("Golfers");
    expect(names).toContain("Calendar");
  });

  test("decides the tabs of a phone and the first page", () => {
    expect(tabItems(business()).map(({ label }) => label)).toEqual(["Tee sheet", "Golfers", "Sales"]);
    expect(tabItems(plain(ALL)).map(({ label }) => label)).toEqual(["Calendar", "Members", "Sales"]);
    expect(tabItems(plain(["purchases:read", "products:read"])).map(({ label }) => label)).toEqual(["Sales"]);
    expect(startItem(business())?.path).toBe("/apps/golf-club/tee_sheet");
  });
});

test("the assistant is there only for a role that manages settings, and never becomes the first page", () => {
  expect(assistantItem(business())?.path).toBe("/assistant");
  expect(assistantItem(business(ALL.filter((permission) => permission !== "settings:manage")))).toBeNull();
  expect(startItem(plain(ALL))?.path).toBe("/calendar");
});

describe("the first page", () => {
  const start = (permissions: Permission[]) => startItem(plain(permissions, []))?.path;

  test("is Calendar when the role can read programs", () => {
    expect(start(["programs:read", "members:read"])).toBe("/calendar");
  });

  test("follows the sidebar, not the order of the permissions", () => {
    expect(start(["members:read", "purchases:read", "products:read"])).toBe("/members");
    expect(start(["products:read", "purchases:read"])).toBe("/sales");
    expect(start(["products:read"])).toBe("/products");
    expect(start(["settings:manage"])).toBe("/apps");
  });

  test("is missing when the role can read no page", () => {
    expect(start([])).toBeUndefined();
    expect(start(["staff:manage"])).toBeUndefined();
  });
});
