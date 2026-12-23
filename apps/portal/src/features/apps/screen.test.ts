import { describe, expect, test } from "bun:test";
import { barShares, placeTimeline, tileActions } from "./screen";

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

  test("places the items of a timeline by their times, and side by side when they overlap", () => {
    const columns = [
      { title: "Room 1", items: [{ title: "Late", start: "10:00", end: "11:00" }, { title: "Early", start: "09:00", end: "10:30" }] },
      { title: "Room 2", items: [{ title: "Short", start: "09:15", end: "09:35" }, { title: "Next", start: "09:35", end: "09:50" }] },
    ];
    const { start, end, columns: placed } = placeTimeline({ from: "09:00", to: "17:30", columns });
    expect([start, end]).toEqual([9, 18]);
    expect(placed[0]!.items).toMatchObject([
      { item: { title: "Early" }, start: 540, end: 630, lane: 0, lanes: 2 },
      { item: { title: "Late" }, start: 600, end: 660, lane: 1, lanes: 2 },
    ]);
    expect(placed[1]!.items).toMatchObject([
      { start: 555, end: 575, lane: 0, lanes: 1 },
      { start: 575, end: 590, lane: 0, lanes: 1 },
    ]);
  });

  test("grows a timeline to show items outside its hours", () => {
    const columns = [{ title: "Room 1", items: [{ title: "Early", start: "07:45", end: "08:30" }, { title: "Night", start: "23:50", end: "24:00" }] }];
    expect(placeTimeline({ from: "09:00", to: "17:00", columns })).toMatchObject({ start: 7, end: 24, columns: [{ items: [{}, { start: 1425, end: 1440 }] }] });
  });
});
