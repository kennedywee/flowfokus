import { createFileRoute } from "@tanstack/react-router";
import { AppEditor, PARTS } from "../../../features/apps/AppEditor";
import { AppDidNotLoad, AppLoading, AppLocked } from "../../../features/apps/AppStates";
import type { EditorPart } from "../../../features/apps/facts";
import { loadApp } from "../../../features/apps/load";
import { keyOf } from "../../../features/forms/FieldRow";
import { useCan } from "../../../lib/organization";

type Loaded = Awaited<ReturnType<typeof loadApp>>;

export const Route = createFileRoute("/$org/apps/$appId_/draft/edit")({
  validateSearch: (search: Record<string, unknown>): { part?: EditorPart } => {
    const part = typeof search.part === "string" ? keyOf(PARTS, search.part) : undefined;
    return part ? { part } : {};
  },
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
  const { part } = Route.useSearch();
  if (!useCan()("settings:manage")) return <AppLocked />;
  if (!app.ok) return <AppDidNotLoad error={app.error} />;
  return <AppEditor key={app.data.app.id} detail={app.data} first={part} />;
}
