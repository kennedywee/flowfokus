import { createFileRoute } from "@tanstack/react-router";
import { WorkingHours } from "../../../features/calendar/WorkingHours";
import { dayKey } from "../../../features/schedule/facts";
import { useOrganization } from "../../../lib/organization";
import { listAvailability } from "../../../lib/staff.functions";
import { isUuid } from "../../../lib/validate";

export const Route = createFileRoute("/$org/calendar/hours")({
  validateSearch: (search: Record<string, unknown>): { host?: string } => (isUuid(search.host) ? { host: search.host } : {}),
  loader: async ({ params }) => ({
    loadedAt: Date.now(),
    availability: await listAvailability({ data: { slug: params.org } }),
  }),
  staticData: {
    trail: () => [{ label: "Working hours" }],
  },
  component: WorkingHoursPage,
});

function WorkingHoursPage() {
  const { availability, loadedAt } = Route.useLoaderData();
  const { timezone } = useOrganization();
  return <WorkingHours availability={availability} hostId={Route.useSearch().host} today={dayKey(new Date(loadedAt).toISOString(), timezone)} />;
}
