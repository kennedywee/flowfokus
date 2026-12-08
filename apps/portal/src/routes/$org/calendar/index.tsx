import { createFileRoute } from "@tanstack/react-router";
import { Calendar, CalendarLoading } from "../../../features/calendar/Calendar";
import { rangeFor, readCalendarSearch, viewOf, type CalendarSearch } from "../../../features/calendar/facts";
import { dayKey } from "../../../features/schedule/facts";
import { listSchedule } from "../../../lib/staff.functions";

export const Route = createFileRoute("/$org/calendar/")({
  validateSearch: (search: Record<string, unknown>): CalendarSearch => readCalendarSearch(search),
  loaderDeps: ({ search }) => ({ view: viewOf(search), date: search.date }),
  loader: async ({ params, deps, parentMatchPromise }) => {
    const loadedAt = Date.now();
    const organization = (await parentMatchPromise).loaderData?.organization;
    const timeZone = organization?.ok ? organization.data.timezone : "UTC";
    const today = dayKey(new Date(loadedAt).toISOString(), timeZone);
    const { from, days } = rangeFor(deps.view, deps.date ?? today);
    return { today, loadedAt, schedule: await listSchedule({ data: { slug: params.org, from, days } }) };
  },
  staticData: {
    topbarLink: { label: "Programs", to: "/$org/programs", icon: "programs", variant: "secondary" },
  },
  pendingComponent: CalendarLoading,
  component: CalendarPage,
});

function CalendarPage() {
  const { schedule, today, loadedAt } = Route.useLoaderData();
  const search = Route.useSearch();
  return <Calendar schedule={schedule} today={today} loadedAt={loadedAt} search={search} />;
}
