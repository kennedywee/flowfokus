import { createFileRoute } from "@tanstack/react-router";
import { AppEditor } from "../../../features/apps/AppEditor";
import { RecordLocked } from "../../../features/build/States";
import { loadPicks } from "../../../features/apps/load";
import { NewApp } from "../../../features/apps/NewApp";
import { listAppBlueprints } from "../../../lib/app.functions";
import { useCan } from "../../../lib/organization";

export const Route = createFileRoute("/$org/apps/new")({
  validateSearch: (search: Record<string, unknown>): { blank?: true } => (search.blank === true ? { blank: true } : {}),
  loader: async ({ params }) => {
    const [blueprints, picks] = await Promise.all([listAppBlueprints({ data: { slug: params.org } }), loadPicks(params.org)]);
    return { blueprints, picks };
  },
  staticData: { crumb: () => "New app" },
  component: NewAppPage,
});

function NewAppPage() {
  const { blueprints, picks } = Route.useLoaderData();
  const { blank } = Route.useSearch();
  if (!useCan()("settings:manage")) return <RecordLocked record="app" />;
  return blank ? <AppEditor picks={picks} /> : <NewApp blueprints={blueprints} />;
}
