import { createFileRoute } from "@tanstack/react-router";
import { AutomationsList, AutomationsLoading } from "../../../features/apps/AutomationsList";
import { loadAutomations } from "../../../features/apps/load";

export const Route = createFileRoute("/$org/automations/")({
  loader: ({ params }) => loadAutomations(params.org),
  staticData: { actionsReserve: "button" },
  pendingComponent: AutomationsLoading,
  component: AutomationsPage,
});

function AutomationsPage() {
  return <AutomationsList loaded={Route.useLoaderData()} />;
}
