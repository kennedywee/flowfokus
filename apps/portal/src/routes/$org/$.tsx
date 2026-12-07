import { createFileRoute, notFound } from "@tanstack/react-router";
import { isRemovedPage } from "../../lib/removed-pages";
import { redirectToStart } from "../../lib/start-redirect";

export const Route = createFileRoute("/$org/$")({
  beforeLoad: ({ params, location }) => {
    if (!isRemovedPage(location.pathname, params.org)) throw notFound();
  },
  loader: ({ params, parentMatchPromise }) => redirectToStart(params.org, parentMatchPromise),
});
