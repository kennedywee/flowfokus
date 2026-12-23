import { createFileRoute } from "@tanstack/react-router";
import { AppsList, AppsLoading } from "../../../features/apps/AppsList";
import { listApps } from "../../../lib/app.functions";
import { NEW_APP_PERMISSIONS } from "../../../lib/topbar-actions";

export const Route = createFileRoute("/$org/apps/")({
  loader: ({ params }) => listApps({ data: { slug: params.org } }),
  staticData: {
    topbarLink: { label: "New app", to: "/$org/apps/new", permissions: NEW_APP_PERMISSIONS, shortcut: "n" },
  },
  pendingComponent: AppsLoading,
  component: AppsPage,
});

function AppsPage() {
  return <AppsList apps={Route.useLoaderData()} />;
}
