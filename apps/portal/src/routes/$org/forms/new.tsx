import { createFileRoute } from "@tanstack/react-router";
import { RecordLocked } from "../../../features/build/States";
import { FormEditor } from "../../../features/forms/FormEditor";
import { useCan } from "../../../lib/organization";
import { listPrograms } from "../../../lib/staff.functions";

export const Route = createFileRoute("/$org/forms/new")({
  loader: ({ params }) => listPrograms({ data: { slug: params.org } }),
  staticData: { actionsReserve: "button", crumb: () => "New form" },
  component: NewFormPage,
});

function NewFormPage() {
  const programs = Route.useLoaderData();
  return useCan()("settings:manage") ? <FormEditor programs={programs.ok ? programs.data : []} /> : <RecordLocked record="form" />;
}
