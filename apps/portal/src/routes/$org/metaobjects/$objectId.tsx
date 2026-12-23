import { createFileRoute } from "@tanstack/react-router";
import { RecordDidNotLoad, RecordLoading } from "../../../features/build/States";
import { loadObjectPage } from "../../../features/objects/load";
import { ObjectDetails } from "../../../features/objects/ObjectDetails";

type Loaded = Awaited<ReturnType<typeof loadObjectPage>>;

export const Route = createFileRoute("/$org/metaobjects/$objectId")({
  loader: ({ params }) => loadObjectPage(params.org, params.objectId),
  staticData: {
    crumb: (data) => {
      const loaded = data as Loaded | undefined;
      return loaded?.ok ? loaded.data.object.name : undefined;
    },
  },
  pendingComponent: () => <RecordLoading record="metaobject" />,
  component: MetaobjectPage,
});

function MetaobjectPage() {
  const loaded = Route.useLoaderData();
  if (!loaded.ok) return <RecordDidNotLoad record="metaobject" error={loaded.error} />;
  return <ObjectDetails key={loaded.data.object.id} {...loaded.data} />;
}
