import { createFileRoute } from "@tanstack/react-router";
import { NewMember } from "../../../features/members/NewMember";
import { NEW_MEMBER_PERMISSIONS, hasAllPermissions } from "../../../lib/topbar-actions";

export const Route = createFileRoute("/$org/members/new")({
  staticData: {
    actionsReserve: (_data, permissions) => (hasAllPermissions(permissions, NEW_MEMBER_PERMISSIONS) ? "button" : undefined),
    crumb: () => "New member",
  },
  component: NewMember,
});
