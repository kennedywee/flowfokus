import { createFileRoute } from "@tanstack/react-router";
import { Calendar, CalendarLoading } from "../../../features/calendar/Calendar";
import { rangeFor, readCalendarSearch, viewOf, type CalendarSearch } from "../../../features/calendar/facts";
import { dayKey } from "../../../features/schedule/facts";
import { listFreeTimes, listPrograms, listSchedule } from "../../../lib/staff.functions";

export const Route = createFileRoute("/$org/calendar/")({
  validateSearch: (search: Record<string, unknown>): CalendarSearch => readCalendarSearch(search),
  loaderDeps: ({ search }) => ({ view: viewOf(search), date: search.date }),
  loader: async ({ params, deps, parentMatchPromise }) => {
    const loadedAt = Date.now();
    const organization = (await parentMatchPromise).loaderData?.organization;
    const timeZone = organization?.ok ? organization.data.timezone : "UTC";
    const today = dayKey(new Date(loadedAt).toISOString(), timeZone);
    const { from, days } = rangeFor(deps.view, deps.date ?? today);
    const range = { slug: params.org, from, days };
    const [schedule, free, programs] = await Promise.all([
      listSchedule({ data: range }),
      listFreeTimes({ data: range }),
      listPrograms({ data: { slug: params.org } }),
    ]);
    return { today, loadedAt, schedule, free: free.ok ? free.data : [], programs: programs.ok ? programs.data : [] };
  },
  staticData: {
    topbarLink: { label: "Programs", to: "/$org/programs", icon: "programs", variant: "secondary" },
  },
  pendingComponent: CalendarLoading,
  component: CalendarPage,
});

function CalendarPage() {
  const { schedule, free, programs, today, loadedAt } = Route.useLoaderData();
  const search = Route.useSearch();
  return <Calendar schedule={schedule} free={free} programs={programs} today={today} loadedAt={loadedAt} search={search} />;
}
