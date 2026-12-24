import { createFileRoute } from "@tanstack/react-router";
import { StartPage } from "../../features/shape/StartPage";
import { listAppBlueprints } from "../../lib/app.functions";
import { getAssistant } from "../../lib/assistant.functions";

interface StartSearch {
  kind?: string;
  again?: true;
}

export const Route = createFileRoute("/$org/start")({
  validateSearch: (search: Record<string, unknown>): StartSearch => ({
    ...(typeof search.kind === "string" ? { kind: search.kind } : {}),
    ...(search.again === true ? { again: true } : {}),
  }),
  loader: async ({ params }) => {
    const data = { slug: params.org };
    const [blueprints, assistant] = await Promise.all([listAppBlueprints({ data }), getAssistant({ data })]);
    return { blueprints, assistant: assistant.ok && assistant.data.available };
  },
  staticData: { crumb: () => "Set up" },
  component: StartRoute,
});

function StartRoute() {
  const { kind, again = false } = Route.useSearch();
  return <StartPage {...Route.useLoaderData()} kind={kind} again={again} />;
}
