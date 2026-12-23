import { describe, expect, test } from "bun:test";
import type { Schemas } from "@flowfokus/api";
import { siteUrl } from "../../lib/organization";
import {
  checkDraft,
  checkPlan,
  checkTicket,
  dayLabel,
  draftChanged,
  draftFields,
  endClock,
  DEFAULT_PROGRAM_COLUMNS,
  DEFAULT_PROGRAM_SORT,
  NO_FILTER,
  activeFilters,
  filterFromSearch,
  filterPrograms,
  datesByMonth,
  followDate,
  hostNames,
  planDates,
  hostOptions,
  isDefaultDisplay,
  lastDate,
  lengthChoices,
  lengthText,
  planSummary,
  priceState,
  pricesOnSale,
  programCounts,
  searchFromFilters,
  sortPrograms,
  readProgramsSearch,
  sessionsAdded,
  ticketPrices,
  todayIn,
  upcomingText,
  type ProgramDraft,
} from "./facts";

function program(overrides: Partial<Schemas["ProgramListItem"]> = {}): Schemas["ProgramListItem"] {
  return {
    id: "p1",
    name: "Yoga Flow",
    description: null,
    kind: "group_class",
    location_id: "l1",
    capacity: 12,
    duration_minutes: 60,
    host_name: "Aina Rahim",
    hosts: [{ id: "h1", name: "Aina Rahim" }],
    published: true,
    created_at: "2026-11-01T00:00:00Z",
    upcoming_count: 4,
    ...overrides,
  };
}

const draft: ProgramDraft = {
  name: "Kettlebell basics",
  kind: "group_class",
  locationId: "l1",
  hostIds: [],
  duration: "60",
  capacity: "12",
  description: "",
  published: false,
};

describe("programs list", () => {
  const list = [
    program({ id: "a", name: "spin Express", host_name: "Marcus Lee", upcoming_count: 9 }),
    program({ id: "b", name: "HIIT 30", kind: "event", published: false, upcoming_count: 2 }),
    program({ id: "c", name: "Sauna session", kind: "appointment", host_name: null, upcoming_count: 0 }),
  ];
  const ids = (items: Schemas["ProgramListItem"][]) => items.map((item) => item.id);

  test("matches the name or the host", () => {
    expect(ids(filterPrograms(list, NO_FILTER, ""))).toEqual(["a", "b", "c"]);
    expect(ids(filterPrograms(list, NO_FILTER, "marcus"))).toEqual(["a"]);
    expect(ids(filterPrograms(list, NO_FILTER, "SAUNA"))).toEqual(["c"]);
  });

  test("filters by kind and visibility from the URL", () => {
    const filter = filterFromSearch(readProgramsSearch({ kind: "event,bogus", visibility: "staff_only" }));
    expect(filter).toEqual({ kind: ["event"], kindNot: false, visibility: ["staff_only"], visibilityNot: false });
    expect(ids(filterPrograms(list, filter, ""))).toEqual(["b"]);
    expect(readProgramsSearch({ q: "  ", kind: 3 })).toEqual({});
  });

  test("a flipped chip keeps its values and keeps what is not them", () => {
    const search = readProgramsSearch({ kind: "event", kind_not: "true", visibility_not: "true" });
    expect(search).toEqual({ kind: "event", kind_not: true });
    const filter = filterFromSearch(search);
    expect(ids(filterPrograms(list, filter, ""))).toEqual(["a", "c"]);
    expect(searchFromFilters(activeFilters(filter))).toEqual({ kind: "event", kind_not: true });
    expect(searchFromFilters([{ field: "kind", values: [], negated: true }])).toEqual({});
  });

  test("counts each kind and visibility", () => {
    expect(programCounts(list)).toEqual({ group_class: 1, event: 1, appointment: 1, published: 2, staff_only: 1 });
  });

  test("sorts by program, host, or upcoming, either way", () => {
    expect(ids(sortPrograms(list, { column: "name", direction: "asc" }))).toEqual(["b", "c", "a"]);
    expect(ids(sortPrograms(list, { column: "name", direction: "desc" }))).toEqual(["a", "c", "b"]);
    expect(ids(sortPrograms(list, { column: "host", direction: "asc" }))).toEqual(["b", "a", "c"]);
    expect(ids(sortPrograms(list, { column: "host", direction: "desc" }))).toEqual(["a", "b", "c"]);
    expect(ids(sortPrograms(list, { column: "upcoming", direction: "desc" }))).toEqual(["a", "b", "c"]);
    expect(isDefaultDisplay(DEFAULT_PROGRAM_SORT, DEFAULT_PROGRAM_COLUMNS)).toBe(true);
    expect(isDefaultDisplay({ column: "host", direction: "asc" }, DEFAULT_PROGRAM_COLUMNS)).toBe(false);
  });

  test("writes lengths and counts", () => {
    expect(lengthText(30)).toBe("30 min");
    expect(lengthText(120)).toBe("2 h");
    expect(lengthText(90)).toBe("1 h 30 min");
    expect(upcomingText(0)).toBe("None");
    expect(upcomingText(1)).toBe("1 session");
    expect(upcomingText(16)).toBe("16 sessions");
  });
});

describe("program page", () => {
  test("a price is on sale, off sale, or archived", () => {
    expect(priceState({ available: true, archived_at: null })).toBe("on_sale");
    expect(priceState({ available: false, archived_at: null })).toBe("off_sale");
    expect(priceState({ available: false, archived_at: "2026-11-01T00:00:00Z" })).toBe("archived");
  });

  test("lists ticket prices by name and sells only those on sale", () => {
    const price = (label: string, available: boolean, archived_at: string | null = null) => ({
      variant_id: "v",
      id: label,
      label,
      amount_minor: 2500,
      currency: "MYR",
      duration_days: null,
      available,
      archived_at,
    });
    const program = { ticket: { product_id: "t", prices: [price("Member guest", false), price("drop-in", true), price("Early bird", false, "2026-11-01T00:00:00Z")] } };
    expect(ticketPrices(program).map((item) => item.label)).toEqual(["drop-in", "Early bird", "Member guest"]);
    expect(pricesOnSale(program).map((item) => item.label)).toEqual(["drop-in"]);
    expect(pricesOnSale({ ticket: null })).toEqual([]);
  });

  test("links to the public site schedule", () => {
    expect(siteUrl("chainsaw", "/schedule", "localhost")).toBe("http://chainsaw.localhost:4002/schedule");
    expect(siteUrl("chainsaw", "/schedule", "portal.flowfokus.com")).toBe("https://chainsaw.flowfokus.com/schedule");
    expect(siteUrl("chainsaw", "/schedule", "staging-portal.sewabro.com")).toBe("https://chainsaw.staging-gym.sewabro.com/schedule");
  });
});

describe("adding sessions", () => {
  test("reads the plan the API accepts", () => {
    expect(checkPlan({ date: "2026-11-17", time: "07:00", weeks: "4", weekdays: [2] })).toEqual({});
    expect(checkPlan({ date: "", time: "7am", weeks: "27", weekdays: [] })).toEqual({
      date: "Choose the first date.",
      time: "Choose a start time.",
      weeks: "Repeat for 1 to 26 weeks.",
      weekdays: "Choose at least one day.",
    });
  });

  test("says when the sessions run", () => {
    expect(endClock("07:00", 60)).toBe("08:00");
    expect(endClock("23:30", 45)).toBe("00:15");
    expect(lastDate("2026-11-17", 4)).toBe("2026-12-08");
    expect(dayLabel("2026-11-17")).toBe("Tue 17 Nov");
    expect(planSummary({ date: "2026-11-17", time: "07:00", weeks: 4, weekdays: [2] })).toEqual({
      count: "4 sessions",
      detail: "Tuesdays, 07:00 · 17 Nov to 8 Dec",
    });
    expect(planSummary({ date: "2026-11-17", time: "07:00", weeks: 1, weekdays: [2] })).toEqual({ count: "1 session", detail: "Tue 17 Nov, 07:00" });
    expect(planSummary({ date: "2026-11-18", time: "09:00", weeks: 2, weekdays: [1, 2, 3, 4, 5] })).toEqual({
      count: "10 sessions",
      detail: "Mon to Fri, 09:00 · 18 Nov to 1 Dec",
    });
    expect(planSummary({ date: "2026-11-16", time: "07:00", weeks: 1, weekdays: [1, 3, 0] }).detail).toBe("Mon, Wed, Sun, 07:00 · 16 Nov to 22 Nov");
  });

  test("today is the business's day", () => {
    expect(todayIn("Asia/Kuala_Lumpur", new Date("2026-11-17T20:00:00Z"))).toBe("2026-11-18");
  });

  test("the toast counts what the API added", () => {
    expect(sessionsAdded(4, 4, 12)).toEqual({ title: "4 sessions added", body: "Each session has 12 spots." });
    expect(sessionsAdded(1, 1, 1)).toEqual({ title: "1 session added", body: "Each session has 1 spot." });
    expect(sessionsAdded(2, 4, 12).body).toBe("Sessions that already existed were skipped.");
  });
});

describe("program form", () => {
  test("checks what the API checks, in staff words", () => {
    expect(checkDraft(draft)).toEqual({});
    expect(checkDraft({ ...draft, name: " ", capacity: "0", duration: "", locationId: "" })).toEqual({
      name: "Enter a name.",
      capacity: "Enter 1 to 10,000.",
      duration: "Choose a length.",
      location: "Choose where it happens.",
    });
    expect(checkDraft({ ...draft, capacity: "10001" }).capacity).toBe("Enter 1 to 10,000.");
  });

  test("sends Note as the description and hosts in order", () => {
    expect(draftFields({ ...draft, description: "  Bring a mat. ", hostIds: ["h2", "h1"] })).toMatchObject({
      description: "Bring a mat.",
      host_ids: ["h2", "h1"],
      capacity: 12,
      duration_minutes: 60,
    });
    expect(draftFields(draft)).toMatchObject({ description: null, host_ids: [] });
  });

  test("keeps a current host who is no longer active staff, and names hosts in order", () => {
    const staff = [{ id: "h1", name: "Aina Razak" }];
    const options = hostOptions(staff, [{ id: "h9", name: "Ravi Menon" }, { id: "h1", name: "Aina Razak" }]);
    expect(options.map((host) => host.id)).toEqual(["h1", "h9"]);
    expect(hostNames(["h9", "h1", "gone"], options)).toBe("Ravi Menon, Aina Razak");
  });

  test("knows when the form changed", () => {
    expect(draftChanged(draft, draft)).toBe(false);
    expect(draftChanged({ ...draft, name: "Other" }, draft)).toBe(true);
    expect(draftChanged({ ...draft, hostIds: [] }, draft)).toBe(false);
    expect(draftChanged({ ...draft, hostIds: ["h1"] }, draft)).toBe(true);
  });

  test("keeps a saved length in the menu", () => {
    expect(lengthChoices(60)).not.toContain(50);
    expect(lengthChoices(50)).toContain(50);
  });

  test("ticket errors are one line each", () => {
    expect(checkTicket("", null, "MYR")).toEqual({ label: "Enter a name, for example Drop-in.", amount: "Enter a price, like 25.50." });
    expect(checkTicket("Drop-in", 3500, "MYR")).toEqual({});
    expect(checkTicket("Drop-in", null, "JPY").amount).toBe("Enter a price, like 25.");
  });
});

describe("plan dates", () => {
  test("lists one date a week from the first date, across a month end", () => {
    expect(planDates({ date: "2026-12-23", time: "18:30", weeks: 3, weekdays: [3] })).toEqual(["2026-12-23", "2026-12-30", "2027-01-06"]);
    expect(planDates({ date: "2026-12-23", time: "18:30", weeks: 1, weekdays: [3] })).toEqual(["2026-12-23"]);
  });

  test("adds each chosen weekday within the weeks counted from the first date", () => {
    expect(planDates({ date: "2026-12-23", time: "09:00", weeks: 1, weekdays: [1, 2, 3, 4, 5] })).toEqual([
      "2026-12-23",
      "2026-12-24",
      "2026-12-25",
      "2026-12-28",
      "2026-12-29",
    ]);
    expect(planDates({ date: "2026-12-23", time: "09:00", weeks: 2, weekdays: [6] })).toEqual(["2026-12-26", "2027-01-02"]);
  });

  test("moves an untouched day with the first date, and keeps chosen days", () => {
    expect(followDate([3], "2026-12-23", "2026-12-25")).toEqual([5]);
    expect(followDate([1, 3], "2026-12-23", "2026-12-25")).toEqual([1, 3]);
    expect(followDate([1], "2026-12-23", "2026-12-25")).toEqual([1]);
  });

  test("groups dates by month with the year, so a run across New Year stays clear", () => {
    expect(datesByMonth(["2026-12-23", "2026-12-30", "2027-01-06"])).toEqual([
      { month: "December 2026", days: [{ date: "2026-12-23", label: "Wed 23" }, { date: "2026-12-30", label: "Wed 30" }] },
      { month: "January 2027", days: [{ date: "2027-01-06", label: "Wed 6" }] },
    ]);
  });
});
