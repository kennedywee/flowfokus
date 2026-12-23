import { createFileRoute } from "@tanstack/react-router";
import { RecordDidNotLoad, RecordLoading, RecordLocked } from "../../../features/build/States";
import { FormEditor } from "../../../features/forms/FormEditor";
import { loadForm } from "../../../features/forms/load";
import { useCan } from "../../../lib/organization";

type Loaded = Awaited<ReturnType<typeof loadForm>>;

export const Route = createFileRoute("/$org/forms/$formId")({
  loader: ({ params }) => loadForm(params.org, params.formId),
  // WHY: The editor keeps the values it opened with, so a cached form would open old questions.
  gcTime: 0,
  staticData: {
    actionsReserve: "pair",
    crumb: (data) => {
      const loaded = data as Loaded | undefined;
      return loaded?.ok ? loaded.data.form.name : undefined;
    },
  },
  pendingComponent: () => <RecordLoading record="form" />,
  component: FormPage,
});

function FormPage() {
  const loaded = Route.useLoaderData();
  if (!useCan()("settings:manage")) return <RecordLocked record="form" />;
  if (!loaded.ok) return <RecordDidNotLoad record="form" error={loaded.error} />;
  return <FormEditor key={loaded.data.form.id} form={loaded.data.form} programs={loaded.data.programs} />;
}
