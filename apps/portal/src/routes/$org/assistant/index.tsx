import { createFileRoute } from "@tanstack/react-router";
import { NewChat } from "../../../features/assistant/NewChat";
import { loadApp } from "../../../features/apps/load";
import { RecordLocked } from "../../../features/build/States";
import { getAssistant } from "../../../lib/assistant.functions";
import { useCan } from "../../../lib/organization";
import { isUuid } from "../../../lib/validate";

export const Route = createFileRoute("/$org/assistant/")({
  validateSearch: (search: Record<string, unknown>): { app?: string } => (isUuid(search.app) ? { app: search.app } : {}),
  loaderDeps: ({ search }) => ({ app: search.app }),
  loader: async ({ params, deps }) => {
    const [assistant, app] = await Promise.all([
      getAssistant({ data: { slug: params.org } }),
      deps.app ? loadApp(params.org, deps.app) : null,
    ]);
    return { assistant, app };
  },
  staticData: { section: "/$org/apps", crumb: () => "Assistant" },
  component: AssistantPage,
});

function AssistantPage() {
  const { assistant, app } = Route.useLoaderData();
  if (!useCan()("settings:manage")) return <RecordLocked record="chat" />;
  return <NewChat assistant={assistant} app={app?.ok ? app.data.app : null} />;
}
