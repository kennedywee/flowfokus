import { createFileRoute } from "@tanstack/react-router";
import { RecordDidNotLoad, RecordLoading, RecordLocked } from "../../../../features/build/States";
import { loadScreenFields, SCREENS } from "../../../../features/objects/screens";
import { ScreenFieldsEditor } from "../../../../features/objects/ScreenFieldsEditor";
import { useCan } from "../../../../lib/organization";

type Loaded = Awaited<ReturnType<typeof loadScreenFields>>;

export const Route = createFileRoute("/$org/metaobjects/fields/$screen")({
  loader: ({ params }) => loadScreenFields(params.org, params.screen),
  // WHY: The editor keeps the values it opened with, so cached fields would open old ones.
  gcTime: 0,
  staticData: {
    actionsReserve: "button",
    crumb: (data) => {
      const loaded = data as Loaded | undefined;
      return loaded?.ok ? `${SCREENS[loaded.data.screen].name} fields` : undefined;
    },
  },
  pendingComponent: () => <RecordLoading record="metaobject" />,
  component: ScreenFieldsPage,
});

function ScreenFieldsPage() {
  const loaded = Route.useLoaderData();
  if (!useCan()("settings:manage")) return <RecordLocked record="metaobject" />;
  if (!loaded.ok) return <RecordDidNotLoad record="metaobject" error={loaded.error} />;
  return <ScreenFieldsEditor key={loaded.data.screen} {...loaded.data} />;
}
