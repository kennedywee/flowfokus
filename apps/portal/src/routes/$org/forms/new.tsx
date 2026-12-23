import { createFileRoute } from "@tanstack/react-router";
import { readDraftSearch } from "../../../features/assistant/draft";
import { loadDraft } from "../../../features/assistant/load";
import { RecordLocked } from "../../../features/build/States";
import { FormEditor } from "../../../features/forms/FormEditor";
import { useCan } from "../../../lib/organization";
import { listPrograms } from "../../../lib/staff.functions";

export const Route = createFileRoute("/$org/forms/new")({
  validateSearch: readDraftSearch,
  loaderDeps: ({ search }) => ({ draft: search.draft }),
  loader: async ({ params, deps }) => {
    const [programs, page] = await Promise.all([listPrograms({ data: { slug: params.org } }), loadDraft(params.org, deps.draft)]);
    return { programs: programs.ok ? programs.data : [], draft: page?.form, key: deps.draft };
  },
  staticData: { actionsReserve: "button", crumb: () => "New form" },
  component: NewFormPage,
});

function NewFormPage() {
  const { programs, draft, key } = Route.useLoaderData();
  return useCan()("settings:manage") ? <FormEditor key={key} programs={programs} draft={draft} /> : <RecordLocked record="form" />;
}
