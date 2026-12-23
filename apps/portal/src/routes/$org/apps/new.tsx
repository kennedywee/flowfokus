import { createFileRoute } from "@tanstack/react-router";
import { AppEditor } from "../../../features/apps/AppEditor";
import { RecordLocked } from "../../../features/build/States";
import { NewApp } from "../../../features/apps/NewApp";
import { listAppBlueprints } from "../../../lib/app.functions";
import { useCan } from "../../../lib/organization";

export const Route = createFileRoute("/$org/apps/new")({
  validateSearch: (search: Record<string, unknown>): { blank?: true } => (search.blank === true ? { blank: true } : {}),
  loader: ({ params }) => listAppBlueprints({ data: { slug: params.org } }),
  staticData: { crumb: () => "New app" },
  component: NewAppPage,
});

function NewAppPage() {
  const blueprints = Route.useLoaderData();
  const { blank } = Route.useSearch();
  if (!useCan()("settings:manage")) return <RecordLocked record="app" />;
  return blank ? <AppEditor /> : <NewApp blueprints={blueprints} />;
}
