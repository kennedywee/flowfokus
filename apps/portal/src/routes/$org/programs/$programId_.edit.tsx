import { createFileRoute } from "@tanstack/react-router";
import { ProgramDidNotLoad, ProgramLoading } from "../../../features/programs/ProgramDetails";
import { ProgramForm } from "../../../features/programs/ProgramForm";
import { failureMessage } from "../../../lib/format";
import { getProgram, listHosts } from "../../../lib/staff.functions";
import { isUuid } from "../../../lib/validate";
import { NEW_PROGRAM_PERMISSIONS, hasAllPermissions } from "../../../lib/topbar-actions";

type Program = Awaited<ReturnType<typeof getProgram>>;
type Loaded = { program: Program; staff: Awaited<ReturnType<typeof listHosts>> };

export const Route = createFileRoute("/$org/programs/$programId_/edit")({
  loader: async ({ params }): Promise<Loaded> => {
    const staff = listHosts({ data: { slug: params.org } });
    if (!isUuid(params.programId)) {
      return { program: { ok: false as const, error: { status: 404, code: "not_found" as const, message: "Program not found" } }, staff: await staff };
    }
    const [program, hosts] = await Promise.all([getProgram({ data: { slug: params.org, id: params.programId } }), staff]);
    return { program, staff: hosts };
  },
  staticData: {
    actionsReserve: (data, permissions) => {
      const loaded = data as Loaded | undefined;
      return loaded?.program.ok && hasAllPermissions(permissions, NEW_PROGRAM_PERMISSIONS) ? "button" : undefined;
    },
    crumb: (data) => {
      const loaded = data as Loaded | undefined;
      return loaded?.program.ok ? loaded.program.data.name : undefined;
    },
  },
  pendingComponent: ProgramLoading,
  component: EditProgramPage,
});

function EditProgramPage() {
  const { program, staff } = Route.useLoaderData();
  if (!program.ok) {
    return <ProgramDidNotLoad notFound={program.error.code === "not_found"} message={failureMessage(program.error)} />;
  }
  return <ProgramForm key={program.data.id} program={program.data} staff={staff.ok ? staff.data : []} />;
}
