import { createFileRoute } from "@tanstack/react-router";
import { AutomationEditor } from "../../../features/automations/AutomationEditor";
import { loadAutomationPage, type LoadedAutomation } from "../../../features/automations/load";
import { RecordDidNotLoad, RecordLoading, RecordLocked } from "../../../features/build/States";
import { useCan } from "../../../lib/organization";

export const Route = createFileRoute("/$org/automations/$automationId")({
  loader: ({ params }) => loadAutomationPage(params.org, params.automationId),
  // WHY: The editor keeps the values it opened with, so a cached automation would open an old draft.
  gcTime: 0,
  staticData: {
    actionsReserve: "button",
    crumb: (data) => {
      const automation = (data as LoadedAutomation | undefined)?.automation;
      return automation?.ok ? automation.data.automation.name : undefined;
    },
  },
  pendingComponent: () => <RecordLoading record="automation" />,
  component: AutomationPage,
});

function AutomationPage() {
  const { automation, runs, choices } = Route.useLoaderData();
  if (!useCan()("settings:manage")) return <RecordLocked record="automation" />;
  if (!automation.ok) return <RecordDidNotLoad record="automation" error={automation.error} />;
  return <AutomationEditor key={automation.data.automation.id} opened={automation.data} runs={runs} choices={choices} />;
}
