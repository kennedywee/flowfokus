import { createFileRoute } from "@tanstack/react-router";
import { readDraftSearch } from "../../../features/assistant/draft";
import { loadDraft } from "../../../features/assistant/load";
import { RecordLocked } from "../../../features/build/States";
import { ObjectEditor } from "../../../features/objects/ObjectEditor";
import { useCan } from "../../../lib/organization";

export const Route = createFileRoute("/$org/metaobjects/new")({
  validateSearch: readDraftSearch,
  loaderDeps: ({ search }) => ({ draft: search.draft }),
  loader: async ({ params, deps }) => ({ draft: (await loadDraft(params.org, deps.draft))?.metaobject, key: deps.draft }),
  staticData: { actionsReserve: "button", crumb: () => "New metaobject" },
  component: NewMetaobjectPage,
});

function NewMetaobjectPage() {
  const { draft, key } = Route.useLoaderData();
  return useCan()("settings:manage") ? <ObjectEditor key={key} draft={draft} /> : <RecordLocked record="metaobject" />;
}
