import { createFileRoute } from "@tanstack/react-router";
import { NewMember } from "../../../features/members/NewMember";

export const Route = createFileRoute("/$org/members/new")({
  staticData: { crumb: () => "New member" },
  component: NewMember,
});
