import { createFileRoute } from "@tanstack/react-router";
import { ListLoading } from "../../../features/build/ListFrame";
import { FORM_COLUMNS, FormsList } from "../../../features/forms/FormsList";
import { loadForms } from "../../../features/forms/load";
import { MANAGE_PERMISSIONS } from "../../../lib/topbar-actions";

export const Route = createFileRoute("/$org/forms/")({
  loader: ({ params }) => loadForms(params.org),
  staticData: {
    topbarLink: { label: "New form", to: "/$org/forms/new", permissions: MANAGE_PERMISSIONS, shortcut: "n" },
  },
  pendingComponent: () => <ListLoading title="Forms" columns={FORM_COLUMNS} />,
  component: FormsPage,
});

function FormsPage() {
  return <FormsList loaded={Route.useLoaderData()} />;
}
