import { createFileRoute } from "@tanstack/react-router";
import { RecordLocked } from "../../../features/build/States";
import { ObjectEditor } from "../../../features/objects/ObjectEditor";
import { useCan } from "../../../lib/organization";

export const Route = createFileRoute("/$org/metaobjects/new")({
  staticData: { actionsReserve: "button", crumb: () => "New metaobject" },
  component: NewMetaobjectPage,
});

function NewMetaobjectPage() {
  return useCan()("settings:manage") ? <ObjectEditor /> : <RecordLocked record="metaobject" />;
}
