import { getRouteApi } from "@tanstack/react-router";

const rootRoute = getRouteApi("__root__");

export function useGym() {
  const { page } = rootRoute.useLoaderData();
  if (page.kind !== "gym") throw new Error("Gym is not loaded");
  return page;
}

export function useSession() {
  return rootRoute.useLoaderData().session;
}

export function useDates() {
  const { organization } = useGym();
  const timeZone = organization.timezone;
  const date = new Intl.DateTimeFormat("en-MY", { dateStyle: "medium", timeZone });
  const calendarDate = new Intl.DateTimeFormat("en-MY", { dateStyle: "medium", timeZone: "UTC" });
  const dateTime = new Intl.DateTimeFormat("en-MY", { dateStyle: "medium", timeStyle: "short", timeZone });
  const time = new Intl.DateTimeFormat("en-MY", { timeStyle: "short", timeZone });
  const day = new Intl.DateTimeFormat("en-MY", { weekday: "long", day: "numeric", month: "long", timeZone });
  const key = new Intl.DateTimeFormat("en-CA", { dateStyle: "short", timeZone });
  return {
    calendarDate: (day: string) => calendarDate.format(new Date(day)),
    date: (iso: string) => date.format(new Date(iso)),
    dateTime: (iso: string) => dateTime.format(new Date(iso)),
    time: (iso: string) => time.format(new Date(iso)),
    day: (iso: string) => day.format(new Date(iso)),
    dayKey: (iso: string) => key.format(new Date(iso)),
  };
}
