import { createFileRoute } from "@tanstack/react-router";
import { APP_COLUMNS, AppsList } from "../../../features/apps/AppsList";
import { ListLoading } from "../../../features/build/ListFrame";
import { listApps } from "../../../lib/app.functions";
import { MANAGE_PERMISSIONS } from "../../../lib/topbar-actions";

export const Route = createFileRoute("/$org/apps/")({
  loader: ({ params }) => listApps({ data: { slug: params.org } }),
  staticData: {
    topbarLink: { label: "New app", to: "/$org/apps/new", permissions: MANAGE_PERMISSIONS, shortcut: "n" },
  },
  pendingComponent: () => <ListLoading title="Apps" columns={APP_COLUMNS} />,
  component: AppsPage,
});

function AppsPage() {
  return <AppsList apps={Route.useLoaderData()} />;
}
