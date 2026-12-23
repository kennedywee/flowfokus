import { describe, expect, test } from "bun:test";
import { barShares, tileActions } from "./screen";

const action = (id: string) => ({ id, label: id, asks: [], sets: [] });

describe("a screen that code describes", () => {
  test("offers only the actions that the entry has now, in the order of the app", () => {
    const table = { actions: [action("rent"), action("release"), action("clean")] };
    expect(tileActions(table, { available_actions: ["clean", "rent", "gone"] }).map(({ id }) => id)).toEqual(["rent", "clean"]);
  });

  test("measures each bar against the longest one", () => {
    expect(barShares([{ value: 5 }, { value: 10 }, { value: 0 }])).toEqual([50, 100, 0]);
    expect(barShares([{ value: 0 }])).toEqual([0]);
    expect(barShares([])).toEqual([]);
  });
});
