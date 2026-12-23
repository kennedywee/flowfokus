import { createFileRoute } from "@tanstack/react-router";
import { ListLoading } from "../../../features/build/ListFrame";
import { OBJECT_COLUMNS, ObjectsList } from "../../../features/objects/ObjectsList";
import { listObjects } from "../../../lib/staff.functions";
import { MANAGE_PERMISSIONS } from "../../../lib/topbar-actions";

export const Route = createFileRoute("/$org/metaobjects/")({
  loader: ({ params }) => listObjects({ data: { slug: params.org } }),
  staticData: {
    topbarLink: { label: "New metaobject", to: "/$org/metaobjects/new", permissions: MANAGE_PERMISSIONS, shortcut: "n" },
  },
  pendingComponent: () => <ListLoading title="Metaobjects" columns={OBJECT_COLUMNS} />,
  component: MetaobjectsPage,
});

function MetaobjectsPage() {
  return <ObjectsList objects={Route.useLoaderData()} />;
}
