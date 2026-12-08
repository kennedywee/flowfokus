import { createFileRoute } from "@tanstack/react-router";
import { FailureNotice } from "../../../components/ui";
import { SaleDetails, SaleDetailsLoading } from "../../../features/sales/SaleDetails";
import { saleActions } from "../../../features/sales/facts";
import { getSale } from "../../../lib/staff.functions";
import { isUuid } from "../../../lib/validate";

type Loaded = { sale: Awaited<ReturnType<typeof getSale>>; loadedAt: number };

export const Route = createFileRoute("/$org/sales/$saleId")({
  loader: async ({ params }): Promise<Loaded> => {
    const loadedAt = Date.now();
    if (!isUuid(params.saleId)) {
      return {
        sale: { ok: false as const, error: { status: 404, code: "not_found" as const, message: "Sale not found" } },
        loadedAt,
      };
    }
    return { sale: await getSale({ data: { slug: params.org, id: params.saleId } }), loadedAt };
  },
  staticData: {
    actionsReserve: (data, permissions) => {
      const loaded = data as Loaded | undefined;
      if (!loaded?.sale.ok) return undefined;
      const actions = saleActions(loaded.sale.data, (permission) => permissions.includes(permission));
      return actions.refund || actions.revoke || actions.void ? "icon" : undefined;
    },
    crumb: (data) => {
      const loaded = data as Loaded | undefined;
      return loaded?.sale.ok ? `Sale ${loaded.sale.data.number}` : undefined;
    },
  },
  pendingComponent: SaleDetailsLoading,
  component: SalePage,
});

function SalePage() {
  const { sale, loadedAt } = Route.useLoaderData();
  if (!sale.ok) {
    return (
      <div className="page">
        <FailureNotice error={sale.error} title="This sale did not load" />
      </div>
    );
  }
  return <SaleDetails sale={sale.data} loadedAt={loadedAt} />;
}
