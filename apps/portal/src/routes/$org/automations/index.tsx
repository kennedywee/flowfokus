import { createFileRoute } from "@tanstack/react-router";
import { AUTOMATION_COLUMNS, AutomationsList } from "../../../features/apps/AutomationsList";
import { ListLoading } from "../../../features/build/ListFrame";
import { loadAutomations } from "../../../features/apps/load";

export const Route = createFileRoute("/$org/automations/")({
  loader: ({ params }) => loadAutomations(params.org),
  staticData: { actionsReserve: "button" },
  pendingComponent: () => <ListLoading title="Automations" columns={AUTOMATION_COLUMNS} />,
  component: AutomationsPage,
});

function AutomationsPage() {
  return <AutomationsList loaded={Route.useLoaderData()} />;
}
