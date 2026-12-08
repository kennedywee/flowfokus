import { createFileRoute } from "@tanstack/react-router";
import { readSalesSearch, type SalesSearch } from "../../../features/sales/facts";
import { SalesList, SalesListLoading } from "../../../features/sales/SalesList";
import { listSales } from "../../../lib/staff.functions";
import { NEW_SALE_PERMISSIONS } from "../../../lib/topbar-actions";

export const Route = createFileRoute("/$org/sales/")({
  validateSearch: (search: Record<string, unknown>): SalesSearch => readSalesSearch(search),
  loader: async ({ params }) => ({
    sales: await listSales({ data: { slug: params.org } }),
    loadedAt: Date.now(),
  }),
  staticData: {
    topbarLink: { label: "New sale", to: "/$org/sales/new", permissions: NEW_SALE_PERMISSIONS, shortcut: "n" },
  },
  pendingComponent: SalesListLoading,
  component: SalesPage,
});

function SalesPage() {
  const { sales, loadedAt } = Route.useLoaderData();
  const search = Route.useSearch();
  return <SalesList sales={sales} search={search} loadedAt={loadedAt} />;
}
