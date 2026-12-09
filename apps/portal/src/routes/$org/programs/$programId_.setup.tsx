import { createFileRoute } from "@tanstack/react-router";
import { ProgramDidNotLoad, ProgramLoading } from "../../../features/programs/ProgramDetails";
import { ProgramSetup } from "../../../features/programs/ProgramSetup";
import { parseSetupStep } from "../../../features/programs/setup";
import { failureMessage } from "../../../lib/format";
import { getProgram } from "../../../lib/staff.functions";
import { isUuid } from "../../../lib/validate";

type Loaded = Awaited<ReturnType<typeof getProgram>>;

export const Route = createFileRoute("/$org/programs/$programId_/setup")({
  validateSearch: (search: Record<string, unknown>): { step?: ReturnType<typeof parseSetupStep> } => ({ step: parseSetupStep(search.step) }),
  loader: async ({ params }): Promise<Loaded> => {
    if (!isUuid(params.programId)) {
      return { ok: false as const, error: { status: 404, code: "not_found" as const, message: "Program not found" } };
    }
    return getProgram({ data: { slug: params.org, id: params.programId } });
  },
  staticData: {
    crumb: (data) => {
      const loaded = data as Loaded | undefined;
      return loaded?.ok ? loaded.data.name : undefined;
    },
  },
  pendingComponent: ProgramLoading,
  component: ProgramSetupPage,
});

function ProgramSetupPage() {
  const loaded = Route.useLoaderData();
  const { step } = Route.useSearch();
  if (!loaded.ok) {
    return <ProgramDidNotLoad notFound={loaded.error.code === "not_found"} message={failureMessage(loaded.error)} />;
  }
  return <ProgramSetup program={loaded.data} step={step} />;
}
