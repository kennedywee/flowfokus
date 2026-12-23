import { createFileRoute } from "@tanstack/react-router";
import { AppDetails } from "../../../features/apps/AppDetails";
import { RecordDidNotLoad, RecordLoading, RecordLocked } from "../../../features/build/States";
import { loadApp } from "../../../features/apps/load";
import { listAppRuns } from "../../../lib/app.functions";
import { useCan } from "../../../lib/organization";

type Loaded = { app: Awaited<ReturnType<typeof loadApp>>; runs: Awaited<ReturnType<typeof listAppRuns>> | null };

export const Route = createFileRoute("/$org/apps/$appId")({
  loader: async ({ params }): Promise<Loaded> => {
    const app = await loadApp(params.org, params.appId);
    return { app, runs: app.ok ? await listAppRuns({ data: { slug: params.org, id: params.appId } }) : null };
  },
  staticData: {
    section: "/$org/apps",
    crumb: (data) => {
      const loaded = data as Loaded | undefined;
      return loaded?.app.ok ? loaded.app.data.app.name : undefined;
    },
  },
  pendingComponent: () => <RecordLoading record="app" />,
  component: AppRoute,
});

function AppRoute() {
  const { app, runs } = Route.useLoaderData();
  const can = useCan();
  if (!can("settings:manage")) return <RecordLocked record="app" />;
  if (!app.ok) return <RecordDidNotLoad record="app" error={app.error} />;
  return <AppDetails key={app.data.app.id} detail={app.data} runs={can("members:read") ? runs : null} />;
}
