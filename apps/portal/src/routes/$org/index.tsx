import { createFileRoute } from "@tanstack/react-router";
import { redirectToStart } from "../../lib/start-redirect";

export const Route = createFileRoute("/$org/")({
  loaderDeps: ({ search }) => ({ settings: search.settings }),
  loader: ({ params, deps, parentMatchPromise }) => redirectToStart(params.org, parentMatchPromise, deps.settings),
});
