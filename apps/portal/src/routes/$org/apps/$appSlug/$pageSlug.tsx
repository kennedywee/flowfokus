import { createFileRoute } from "@tanstack/react-router";
import { FailureNotice } from "../../../../components/ui";
import { AppPage } from "../../../../features/apps/AppPage";
import { getAppPage } from "../../../../lib/app.functions";

type Loaded = Awaited<ReturnType<typeof getAppPage>>;

export const Route = createFileRoute("/$org/apps/$appSlug/$pageSlug")({
  validateSearch: (search: Record<string, unknown>): { draft?: true } => (search.draft === true ? { draft: true } : {}),
  loaderDeps: ({ search }) => ({ draft: search.draft === true }),
  loader: ({ params, deps }) =>
    getAppPage({ data: { slug: params.org, app: params.appSlug, page: params.pageSlug, draft: deps.draft } }),
  staticData: {
    crumb: (data) => {
      const loaded = data as Loaded | undefined;
      return loaded?.ok ? loaded.data.app_name : undefined;
    },
  },
  component: AppPageRoute,
});

function AppPageRoute() {
  const view = Route.useLoaderData();
  const { appSlug, pageSlug } = Route.useParams();
  if (!view.ok) {
    return (
      <div className="page">
        <FailureNotice error={view.error} title="This page did not load" />
      </div>
    );
  }
  return <AppPage key={`${appSlug}/${pageSlug}`} view={view.data} app={appSlug} />;
}
