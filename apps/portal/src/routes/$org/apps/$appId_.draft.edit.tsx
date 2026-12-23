import { createFileRoute } from "@tanstack/react-router";
import { AppEditor } from "../../../features/apps/AppEditor";
import { AppDidNotLoad, AppLoading, AppLocked } from "../../../features/apps/AppStates";
import { loadApp } from "../../../features/apps/load";
import { useCan } from "../../../lib/organization";

type Loaded = Awaited<ReturnType<typeof loadApp>>;

export const Route = createFileRoute("/$org/apps/$appId_/draft/edit")({
  loader: ({ params }) => loadApp(params.org, params.appId),
  // WHY: The form keeps the values it opened with, so a cached app would open an old draft.
  gcTime: 0,
  staticData: {
    section: "/$org/apps",
    actionsReserve: "button",
    crumb: (data) => {
      const loaded = data as Loaded | undefined;
      return loaded?.ok ? loaded.data.app.name : undefined;
    },
  },
  pendingComponent: AppLoading,
  component: EditAppPage,
});

function EditAppPage() {
  const app = Route.useLoaderData();
  if (!useCan()("settings:manage")) return <AppLocked />;
  if (!app.ok) return <AppDidNotLoad error={app.error} />;
  return <AppEditor key={app.data.app.id} detail={app.data} />;
}
