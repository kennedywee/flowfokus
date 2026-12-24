import { describe, expect, test } from "bun:test";
import type { Schemas } from "@flowfokus/api";
import { listFieldChanges, newListChanges, recordFieldChanges } from "./lists";
import { pagesOf } from "./start";

const field = (id: string): Schemas["AppField"] => ({ id, label: id, kind: "text", required: false, options: [] });
const lockers = { type: "locker", name: "Lockers", fields: [field("name"), field("size")] };
const manifest: Schemas["AppManifest"] = {
  schema_version: 1,
  name: "Business",
  icon: "people",
  objects: [lockers],
  pages: [{ slug: "lockers", title: "Lockers", blocks: [{ kind: "table", title: "Lockers", object_type: "locker", columns: ["name", "size"] }] }],
  member_panels: [],
  record_fields: { member: [field("handicap"), field("shirt")] },
  sidebar: { groups: [{ items: [{ app_page: "lockers" }, { page: "members", label: "Golfers" }] }, { items: [{ page: "sales" }] }] },
};

describe("lists of the business", () => {
  test("a new list comes with a page that has its own address", () => {
    const { pages, objects } = newListChanges(manifest, { ...lockers, type: "new" });
    expect(objects).toHaveLength(1);
    expect(pages?.[0]).toMatchObject({ slug: "lockers-2", title: "Lockers", blocks: [{ object_type: "new", columns: ["name", "size"] }] });
  });

  test("a new field becomes a column, and a removed field leaves the table", () => {
    const { pages, objects } = listFieldChanges(manifest, "locker", [field("name"), field("key")]);
    expect(objects?.[0]?.fields.map(({ id }) => id)).toEqual(["name", "key"]);
    expect(pages?.[0]?.blocks[0]).toMatchObject({ columns: ["name", "key"] });
  });

  test("a new label changes no page", () => {
    expect(listFieldChanges(manifest, "locker", [{ ...field("name"), label: "Number" }, field("size")]).pages).toBeUndefined();
  });
});

test("a field that left a record is removed by name", () => {
  expect(recordFieldChanges(manifest, "member", [field("shirt")])).toEqual({
    record_fields: { member: [field("shirt")] },
    remove: { record_fields: [{ record: "member", id: "handicap" }] },
  });
  expect(recordFieldChanges(manifest, "member", []).record_fields).toBeUndefined();
});

test("a business on the start page lists its pages by their names", () => {
  expect(pagesOf({ manifest })).toBe("Lockers, Golfers, Sales");
});
