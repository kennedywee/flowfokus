import { createFileRoute } from "@tanstack/react-router";
import { NewSale, NewSaleLoading } from "../../../features/sales/NewSale";
import { listMembers, listProducts } from "../../../lib/staff.functions";
import { isUuid } from "../../../lib/validate";
import { NEW_SALE_PERMISSIONS, hasAllPermissions } from "../../../lib/topbar-actions";

export const Route = createFileRoute("/$org/sales/new")({
  validateSearch: (search: Record<string, unknown>): { member?: string; price?: string } => ({
    ...(isUuid(search.member) ? { member: search.member } : {}),
    ...(isUuid(search.price) ? { price: search.price } : {}),
  }),
  loader: async ({ params }) => {
    const [members, products] = await Promise.all([
      listMembers({ data: { slug: params.org } }),
      listProducts({ data: { slug: params.org } }),
    ]);
    return { members, products };
  },
  staticData: {
    actionsReserve: (_data, permissions) => (hasAllPermissions(permissions, NEW_SALE_PERMISSIONS) ? "button" : undefined),
    crumb: () => "New sale",
  },
  pendingComponent: NewSaleLoading,
  component: NewSalePage,
});

function NewSalePage() {
  const data = Route.useLoaderData();
  const { member, price } = Route.useSearch();
  return <NewSale data={data} memberId={member} priceId={price} />;
}
