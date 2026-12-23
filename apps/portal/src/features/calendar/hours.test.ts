import { describe, expect, test } from "bun:test";
import { dayError, nextHours, sameHours, timeOffText, type Hours } from "./hours";

const PLACE = "11111111-1111-4111-8111-111111111111";
const TZ = "Asia/Kuala_Lumpur";
const hours = (starts_at: string, ends_at: string, weekday = 1): Hours => ({ location_id: PLACE, weekday, starts_at, ends_at });

describe("working hours", () => {
  test("names what is wrong with a day", () => {
    expect(dayError([hours("09:00", "12:00"), hours("12:00", "17:00")], 1)).toBeUndefined();
    expect(dayError([hours("09:00", "")], 1)).toBe("Enter a start and an end");
    expect(dayError([hours("12:00", "09:00")], 1)).toBe("The end must be after the start");
    expect(dayError([hours("11:00", "17:00"), hours("09:00", "12:00")], 1)).toBe("These hours overlap");
    expect(dayError([hours("12:00", "09:00")], 2)).toBeUndefined();
  });

  test("adds hours after the last ones of the day", () => {
    expect(nextHours([], 1, PLACE)).toEqual(hours("09:00", "17:00"));
    expect(nextHours([hours("09:00", "12:30")], 1, PLACE)).toEqual(hours("13:00", "14:00"));
  });

  test("compares a week in any order", () => {
    const week = [hours("09:00", "12:00"), hours("09:00", "12:00", 2)];
    expect(sameHours(week, [...week].reverse())).toBe(true);
    expect(sameHours(week, week.slice(1))).toBe(false);
  });

  test("names time off by day, range, or part of a day", () => {
    const off = (starts: string, ends: string) => ({
      starts_at: new Date(`${starts}:00+08:00`).toISOString(),
      ends_at: new Date(`${ends}:00+08:00`).toISOString(),
    });
    expect(timeOffText(off("2026-12-24T00:00", "2026-12-25T00:00"), TZ)).toBe("Thu 24 Dec 2026");
    expect(timeOffText(off("2026-12-24T00:00", "2026-12-27T00:00"), TZ)).toBe("Thu 24 Dec 2026 – Sat 26 Dec 2026");
    expect(timeOffText(off("2026-12-24T09:00", "2026-12-24T12:00"), TZ)).toBe("Thu 24 Dec 2026 · 09:00 – 12:00");
  });
});
