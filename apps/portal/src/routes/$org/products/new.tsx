import { createFileRoute } from "@tanstack/react-router";
import { readDraftSearch } from "../../../features/assistant/draft";
import { loadDraft } from "../../../features/assistant/load";
import { ProductForm } from "../../../features/products/ProductForm";
import { listPrograms } from "../../../lib/staff.functions";
import { NEW_PRODUCT_PERMISSIONS, hasAllPermissions } from "../../../lib/topbar-actions";

export const Route = createFileRoute("/$org/products/new")({
  validateSearch: readDraftSearch,
  loaderDeps: ({ search }) => ({ draft: search.draft }),
  loader: async ({ params, deps }) => {
    const [programs, page] = await Promise.all([listPrograms({ data: { slug: params.org } }), loadDraft(params.org, deps.draft)]);
    return { programs: programs.ok ? programs.data : [], draft: page?.product, key: deps.draft };
  },
  staticData: {
    actionsReserve: (_data, permissions) => (hasAllPermissions(permissions, NEW_PRODUCT_PERMISSIONS) ? "button" : undefined),
    crumb: () => "New product",
  },
  component: NewProductPage,
});

function NewProductPage() {
  const { programs, draft, key } = Route.useLoaderData();
  return <ProductForm key={key} programs={programs} draft={draft} />;
}
