import { type IconName } from "@/components/ui/icon";
import type { Schemas } from "@flowfokus/api";
import { formatMoney } from "../../lib/format";
import { paymentFact } from "./facts";

export const METHOD_ICON: Record<Schemas["PaymentMethod"], IconName> = {
  cash: "cash",
  bank_transfer: "bank",
  online: "gymSite",
};

export function SaleAmount({ sale }: { sale: Schemas["Sale"] }) {
  const payment = paymentFact(sale);
  return (
    <span className="sale-amount">
      <span className="sale-amount__total" data-void={sale.voided_at ? true : undefined}>
        {formatMoney(sale.total_minor, sale.currency)}
      </span>
      {!sale.voided_at && sale.balance_minor > 0 ? (
        <span className="sale-amount__note" data-state={payment.state}>
          {formatMoney(sale.balance_minor, sale.currency)} due
        </span>
      ) : sale.refunded_minor > 0 ? (
        <span className="sale-amount__note">{formatMoney(sale.refunded_minor, sale.currency)} refunded</span>
      ) : null}
    </span>
  );
}
