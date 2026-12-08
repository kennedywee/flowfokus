import { createFileRoute } from "@tanstack/react-router";
import { ProgramForm } from "../../../features/programs/ProgramForm";
import { NEW_PROGRAM_PERMISSIONS, hasAllPermissions } from "../../../lib/topbar-actions";

export const Route = createFileRoute("/$org/programs/new")({
  staticData: {
    actionsReserve: (_data, permissions) => (hasAllPermissions(permissions, NEW_PROGRAM_PERMISSIONS) ? "button" : undefined),
    crumb: () => "New program",
  },
  component: NewProgramPage,
});

function NewProgramPage() {
  return <ProgramForm />;
}
