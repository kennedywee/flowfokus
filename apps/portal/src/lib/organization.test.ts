import { describe, expect, test } from "bun:test";
import { ALL_LOCATIONS, resolveLocationScope } from "./organization";

const front = { id: "0b7c1d2e-3f40-4a5b-8c6d-7e8f9a0b1c2d", name: "Front desk" };
const annex = { id: "1c8d2e3f-4a51-4b6c-9d7e-8f9a0b1c2d3e", name: "Annex" };

describe("resolveLocationScope", () => {
  test("returns null when the organization has no locations", () => {
    expect(resolveLocationScope([], null)).toBeNull();
    expect(resolveLocationScope([], front.id)).toBeNull();
  });

  test("a single location always scopes to that location", () => {
    expect(resolveLocationScope([front], null)).toEqual(front);
    expect(resolveLocationScope([front], ALL_LOCATIONS)).toEqual(front);
  });

  test("several locations with no choice mean All locations", () => {
    expect(resolveLocationScope([front, annex], null)).toBeNull();
  });

  test("several locations with All locations chosen mean All locations", () => {
    expect(resolveLocationScope([front, annex], ALL_LOCATIONS)).toBeNull();
  });

  test("a chosen location scopes to that location", () => {
    expect(resolveLocationScope([front, annex], annex.id)).toEqual(annex);
  });

  test("a stale or unknown location falls back to All locations", () => {
    expect(resolveLocationScope([front, annex], "2d9e3f4a-5b62-4c7d-8e8f-9a0b1c2d3e4f")).toBeNull();
  });
});
