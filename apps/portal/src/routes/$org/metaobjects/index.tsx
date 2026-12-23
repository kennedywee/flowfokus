import { createFileRoute } from "@tanstack/react-router";
import { ListLoading } from "../../../features/build/ListFrame";
import { OBJECT_COLUMNS, ObjectsList } from "../../../features/objects/ObjectsList";
import { listObjects, listScreenFields } from "../../../lib/staff.functions";
import { MANAGE_PERMISSIONS } from "../../../lib/topbar-actions";

export const Route = createFileRoute("/$org/metaobjects/")({
  loader: async ({ params }) => {
    const data = { slug: params.org };
    const [objects, screens] = await Promise.all([listObjects({ data }), listScreenFields({ data })]);
    return { objects, screens };
  },
  staticData: {
    topbarLink: { label: "New metaobject", to: "/$org/metaobjects/new", permissions: MANAGE_PERMISSIONS, shortcut: "n" },
  },
  pendingComponent: () => <ListLoading title="Metaobjects" columns={OBJECT_COLUMNS} />,
  component: MetaobjectsPage,
});

function MetaobjectsPage() {
  return <ObjectsList {...Route.useLoaderData()} />;
}
