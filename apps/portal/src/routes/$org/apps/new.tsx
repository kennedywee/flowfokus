import { createFileRoute } from "@tanstack/react-router";
import { AppEditor } from "../../../features/apps/AppEditor";
import { RecordLocked } from "../../../features/build/States";
import { NewApp } from "../../../features/apps/NewApp";
import { listAppBlueprints } from "../../../lib/app.functions";
import { getAssistant } from "../../../lib/assistant.functions";
import { useCan, useOrganization } from "../../../lib/organization";

export const Route = createFileRoute("/$org/apps/new")({
  validateSearch: (search: Record<string, unknown>): { blank?: true } => (search.blank === true ? { blank: true } : {}),
  loader: async ({ params }) => {
    const [blueprints, assistant] = await Promise.all([
      listAppBlueprints({ data: { slug: params.org } }),
      getAssistant({ data: { slug: params.org } }),
    ]);
    return { blueprints, assistant };
  },
  staticData: { crumb: () => "New app" },
  component: NewAppPage,
});

function NewAppPage() {
  const { blueprints, assistant } = Route.useLoaderData();
  const { blank } = Route.useSearch();
  const { features } = useOrganization();
  const connected = features.includes("assistant") && assistant.ok && assistant.data.available;
  if (!useCan()("settings:manage")) return <RecordLocked record="app" />;
  return blank ? <AppEditor /> : <NewApp blueprints={blueprints} assistant={connected ? assistant.data : null} />;
}
