import { createFileRoute } from "@tanstack/react-router";
import { readProgramsSearch, type ProgramsSearch } from "../../../features/programs/facts";
import { ProgramsList, ProgramsLoading } from "../../../features/programs/ProgramsList";
import { listPrograms } from "../../../lib/staff.functions";
import { NEW_PROGRAM_PERMISSIONS } from "../../../lib/topbar-actions";

export const Route = createFileRoute("/$org/programs/")({
  validateSearch: (search: Record<string, unknown>): ProgramsSearch => readProgramsSearch(search),
  loader: ({ params }) => listPrograms({ data: { slug: params.org } }),
  staticData: {
    topbarLink: { label: "New program", to: "/$org/programs/new", permissions: NEW_PROGRAM_PERMISSIONS, shortcut: "n" },
  },
  pendingComponent: ProgramsLoading,
  component: ProgramsPage,
});

function ProgramsPage() {
  const programs = Route.useLoaderData();
  const search = Route.useSearch();
  return <ProgramsList programs={programs} search={search} />;
}
