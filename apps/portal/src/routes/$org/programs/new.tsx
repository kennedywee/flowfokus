import { createFileRoute } from "@tanstack/react-router";
import { ProgramForm } from "../../../features/programs/ProgramForm";

export const Route = createFileRoute("/$org/programs/new")({
  staticData: { crumb: () => "New program" },
  component: NewProgramPage,
});

function NewProgramPage() {
  return <ProgramForm />;
}
