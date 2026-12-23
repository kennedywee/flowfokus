import { createFileRoute } from "@tanstack/react-router";
import { RecordDidNotLoad, RecordLoading, RecordLocked } from "../../../features/build/States";
import { loadObject } from "../../../features/objects/load";
import { ObjectEditor } from "../../../features/objects/ObjectEditor";
import { useCan } from "../../../lib/organization";

type Loaded = Awaited<ReturnType<typeof loadObject>>;

export const Route = createFileRoute("/$org/metaobjects/$objectId_/edit")({
  loader: ({ params }) => loadObject(params.org, params.objectId),
  // WHY: The editor keeps the values it opened with, so a cached metaobject would open old fields.
  gcTime: 0,
  staticData: {
    actionsReserve: "button",
    crumb: (data) => {
      const loaded = data as Loaded | undefined;
      return loaded?.ok ? loaded.data.name : undefined;
    },
  },
  pendingComponent: () => <RecordLoading record="metaobject" />,
  component: EditMetaobjectPage,
});

function EditMetaobjectPage() {
  const object = Route.useLoaderData();
  if (!useCan()("settings:manage")) return <RecordLocked record="metaobject" />;
  if (!object.ok) return <RecordDidNotLoad record="metaobject" error={object.error} />;
  return <ObjectEditor key={object.data.id} object={object.data} />;
}
