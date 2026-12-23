import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { type DraftSearch, readDraftSearch } from "../../../features/assistant/draft";
import { loadDraft } from "../../../features/assistant/load";
import { NewProgram } from "../../../features/programs/NewProgram";
import { parseWizardStep, type WizardStep } from "../../../features/programs/wizard";
import { listHosts } from "../../../lib/staff.functions";

export const Route = createFileRoute("/$org/programs/new")({
  validateSearch: (search: Record<string, unknown>): DraftSearch & { step?: WizardStep } => ({
    ...readDraftSearch(search),
    step: parseWizardStep(search.step),
  }),
  loaderDeps: ({ search }) => ({ draft: search.draft }),
  loader: async ({ params, deps }) => {
    const [staff, page] = await Promise.all([listHosts({ data: { slug: params.org } }), loadDraft(params.org, deps.draft)]);
    return { staff: staff.ok ? staff.data : [], draft: page?.program, key: deps.draft };
  },
  staticData: {
    crumb: () => "New program",
  },
  component: NewProgramPage,
});

function NewProgramPage() {
  const { step } = Route.useSearch();
  const { staff, draft, key } = Route.useLoaderData();
  const navigate = useNavigate({ from: Route.fullPath });
  return (
    <NewProgram
      key={key}
      step={step}
      onStep={(next, replace) => void navigate({ search: (current) => ({ ...current, step: next }), replace })}
      staff={staff}
      draft={draft}
    />
  );
}
