import { describe, expect, test } from "bun:test";
import { type Group, hiddenRows, hideItem, placeItem, renameGroup, renameItem, shapeGroups, stepItem, toRow } from "./sidebar";

const golf = { slug: "business", name: "Golf club", icon: "location" as const, pages: [{ slug: "tee_sheet", title: "Tee sheet" }, { slug: "buggies", title: "Buggies" }] };
const groups: Group[] = [
  { items: [{ app_page: "tee_sheet" }, { page: "members", label: "Golfers" }] },
  { label: "Business", items: [{ page: "sales" }, { page: "products", label: "Fees" }] },
];
const organization = { apps: [golf], sidebar: { app: "business", groups } };
const names = (list: Group[] | null) => list?.map(({ label, items }) => [label ?? null, ...items.map((item) => toRow(item, organization)?.label)]);

describe("arranging the sidebar", () => {
  test("a business without a shape starts from the usual pages", () => {
    expect(shapeGroups({ apps: [] }).map(({ label }) => label)).toEqual([undefined, "Catalog", "Customize"]);
  });

  test("drops a page before another one, also in another group", () => {
    expect(names(placeItem(groups, { page: "sales" }, { group: 0, before: "/members" }))).toEqual([[null, "Tee sheet", "Sales", "Golfers"], ["Business", "Fees"]]);
    expect(names(placeItem(groups, { app_page: "tee_sheet" }, { group: 0, before: null }))?.[0]).toEqual([null, "Golfers", "Tee sheet"]);
  });

  test("a drop in the same place changes nothing", () => {
    expect(placeItem(groups, { app_page: "tee_sheet" }, { group: 0, before: "/members" })).toBeNull();
    expect(placeItem(groups, { page: "sales" }, { group: 1, before: "/sales" })).toBeNull();
  });

  test("steps through a group and into the next one", () => {
    expect(names(stepItem(groups, "/members", -1))?.[0]).toEqual([null, "Golfers", "Tee sheet"]);
    expect(names(stepItem(groups, "/members", 1))).toEqual([[null, "Tee sheet"], ["Business", "Golfers", "Sales", "Fees"]]);
    expect(stepItem(groups, "/products", 1)).toBeNull();
    expect(stepItem(groups, "own/tee_sheet", -1)).toBeNull();
  });

  test("a new group takes the page, and an empty group goes away", () => {
    expect(names(placeItem(groups, { page: "sales" }, { group: 2, before: null }))).toEqual([[null, "Tee sheet", "Golfers"], ["Business", "Fees"], ["New group", "Sales"]]);
    expect(names(hideItem([{ items: [{ page: "sales" }] }, groups[0]!], "/sales"))).toEqual([[null, "Tee sheet", "Golfers"]]);
    expect(hideItem([{ items: [{ page: "sales" }] }], "/sales")).toBeNull();
  });

  test("lists what is hidden, with the pages of the business first", () => {
    const labels = hiddenRows(groups, organization).map(({ label }) => label);
    expect(labels.slice(0, 3)).toEqual(["Buggies", "Calendar", "Programs"]);
    expect(labels).not.toContain("Members");
  });

  test("a name replaces the usual one, and an empty name brings it back", () => {
    expect(renameItem(groups, "/sales", " Till ")[1]?.items).toEqual([{ page: "sales", label: "Till" }, { page: "products", label: "Fees" }]);
    expect(renameItem(groups, "/members", "")[0]?.items[1]).toEqual({ page: "members" });
    expect(renameItem(groups, "/members", "Members")[0]?.items[1]).toEqual({ page: "members" });
    expect(renameGroup(groups, 1, "")[1]).toEqual({ items: groups[1]!.items });
    expect(renameGroup(groups, 0, "Club")[0]?.label).toBe("Club");
  });
});
