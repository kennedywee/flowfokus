import { createFileRoute, redirect } from "@tanstack/react-router";

export const Route = createFileRoute("/$org/schedule/$occurrenceId")({
  beforeLoad: ({ params }) => {
    throw redirect({ to: "/$org/calendar/$occurrenceId", params, replace: true });
  },
});
