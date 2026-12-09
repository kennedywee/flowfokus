import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { NewProgram } from "../../../features/programs/NewProgram";
import { parseWizardStep, type WizardStep } from "../../../features/programs/wizard";
import { listHosts } from "../../../lib/staff.functions";

export const Route = createFileRoute("/$org/programs/new")({
  validateSearch: (search: Record<string, unknown>): { step?: WizardStep } => ({ step: parseWizardStep(search.step) }),
  loader: ({ params }) => listHosts({ data: { slug: params.org } }),
  staticData: {
    crumb: () => "New program",
  },
  component: NewProgramPage,
});

function NewProgramPage() {
  const { step } = Route.useSearch();
  const staff = Route.useLoaderData();
  const navigate = useNavigate({ from: Route.fullPath });
  return <NewProgram step={step} onStep={(next) => void navigate({ search: { step: next } })} staff={staff.ok ? staff.data : []} />;
}
