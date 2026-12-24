import { describe, expect, test } from "bun:test";
import { PAGES } from "../lib/pages";
import { hidesTabBar, ownerTab } from "./TabBar";

const TABS = PAGES.slice(0, 3);

describe("phone tab bar", () => {
  test("selects the tab that owns the page", () => {
    expect(ownerTab("/chainsaw/calendar", "chainsaw", TABS)).toBe("Calendar");
    expect(ownerTab("/chainsaw/members/abc", "chainsaw", TABS)).toBe("Members");
    expect(ownerTab("/chainsaw/sales/new", "chainsaw", TABS)).toBe("Sales");
  });

  test("gives every other page to More", () => {
    expect(ownerTab("/chainsaw/programs", "chainsaw", TABS)).toBe("More");
    expect(ownerTab("/chainsaw/salesy", "chainsaw", TABS)).toBe("More");
  });

  test("hides on full-page create forms", () => {
    expect(hidesTabBar("/chainsaw/sales/new", "chainsaw")).toBe(true);
    expect(hidesTabBar("/chainsaw/members/new/", "chainsaw")).toBe(true);
    expect(hidesTabBar("/chainsaw/programs/new", "chainsaw")).toBe(true);
    expect(hidesTabBar("/chainsaw/programs/0b0c/edit", "chainsaw")).toBe(true);
    expect(hidesTabBar("/chainsaw/products/new", "chainsaw")).toBe(true);
    expect(hidesTabBar("/chainsaw/products/0b0c/edit", "chainsaw")).toBe(true);
    expect(hidesTabBar("/chainsaw/forms/0b0c", "chainsaw")).toBe(true);
    expect(hidesTabBar("/chainsaw/forms", "chainsaw")).toBe(false);
    expect(hidesTabBar("/chainsaw/metaobjects/0b0c/edit", "chainsaw")).toBe(true);
    expect(hidesTabBar("/chainsaw/metaobjects/fields/member", "chainsaw")).toBe(true);
    expect(hidesTabBar("/chainsaw/metaobjects/0b0c", "chainsaw")).toBe(false);
    expect(hidesTabBar("/chainsaw/apps/new", "chainsaw")).toBe(true);
    expect(hidesTabBar("/chainsaw/apps/0b0c/draft/edit", "chainsaw")).toBe(true);
    expect(hidesTabBar("/chainsaw/apps/lockers/edit", "chainsaw")).toBe(false);
    expect(hidesTabBar("/chainsaw/automations/0b0c", "chainsaw")).toBe(true);
    expect(hidesTabBar("/chainsaw/automations", "chainsaw")).toBe(false);
    expect(hidesTabBar("/chainsaw/sales", "chainsaw")).toBe(false);
    expect(hidesTabBar("/chainsaw/programs/0b0c", "chainsaw")).toBe(false);
  });
});
