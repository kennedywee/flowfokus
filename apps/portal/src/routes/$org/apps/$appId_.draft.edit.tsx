import { createFileRoute } from "@tanstack/react-router";
import { AppEditor, PARTS } from "../../../features/apps/AppEditor";
import { RecordDidNotLoad, RecordLoading, RecordLocked } from "../../../features/build/States";
import type { EditorPart } from "../../../features/apps/facts";
import { loadApp, loadPicks } from "../../../features/apps/load";
import { keyOf } from "../../../features/forms/FieldRow";
import { useCan } from "../../../lib/organization";

type Loaded = Awaited<ReturnType<typeof loadApp>>;

export const Route = createFileRoute("/$org/apps/$appId_/draft/edit")({
  validateSearch: (search: Record<string, unknown>): { part?: EditorPart } => {
    const part = typeof search.part === "string" ? keyOf(PARTS, search.part) : undefined;
    return part ? { part } : {};
  },
  loader: async ({ params }) => {
    const [app, picks] = await Promise.all([loadApp(params.org, params.appId), loadPicks(params.org)]);
    return { app, picks };
  },
  // WHY: The form keeps the values it opened with, so a cached app would open an old draft.
  gcTime: 0,
  staticData: {
    section: "/$org/apps",
    actionsReserve: "button",
    crumb: (data) => {
      const app = (data as { app: Loaded } | undefined)?.app;
      return app?.ok ? app.data.app.name : undefined;
    },
  },
  pendingComponent: () => <RecordLoading record="app" />,
  component: EditAppPage,
});

function EditAppPage() {
  const { app, picks } = Route.useLoaderData();
  const { part } = Route.useSearch();
  if (!useCan()("settings:manage")) return <RecordLocked record="app" />;
  if (!app.ok) return <RecordDidNotLoad record="app" error={app.error} />;
  return <AppEditor key={app.data.app.id} detail={app.data} first={part} picks={picks} />;
}
