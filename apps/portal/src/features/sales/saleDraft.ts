import type { Schemas } from "@flowfokus/api";
import { PAYMENT_METHOD_LABEL, formatBenefitUsage, formatDuration, formatMoney } from "../../lib/format";

export type SaleKind = Exclude<Schemas["ProductKind"], "ticket">;

export interface SaleOption {
  product: Schemas["StaffProduct"];
  price: Schemas["Price"];
  kind: SaleKind;
}

export function saleOptions(products: Schemas["StaffProduct"][]): SaleOption[] {
  return products.flatMap((product) =>
    product.kind === "ticket"
      ? []
      : product.prices.filter((price) => price.available).map((price) => ({ product, price, kind: product.kind as SaleKind })),
  );
}

export function optionTitle(option: SaleOption, options: SaleOption[]): string {
  const siblings = options.filter((item) => item.product.id === option.product.id).length;
  return siblings > 1 ? `${option.product.name} · ${option.price.label}` : option.product.name;
}

export function optionFacts(option: SaleOption): string {
  const limited = option.product.benefits.find((benefit) => benefit.usage_limit !== null);
  return [
    limited ? formatBenefitUsage(limited) : null,
    formatDuration(option.price.duration_days),
    option.product.published ? null : "Staff only",
  ]
    .filter(Boolean)
    .join(" · ");
}

export function filterOptions(options: SaleOption[], query: string, kind: SaleKind | "all"): SaleOption[] {
  const needle = query.trim().toLowerCase();
  return options.filter(
    (option) =>
      (kind === "all" || option.kind === kind) &&
      (!needle || `${option.product.name} ${option.price.label}`.toLowerCase().includes(needle)),
  );
}

export interface DraftPayment {
  method: Schemas["ManualPaymentMethod"];
  amount_minor: number;
  reference: string;
}

export interface NewSaleErrors {
  member?: string;
  product?: string;
  location?: string;
}

export function checkNewSale(draft: { memberId: string; priceId: string; locationId: string }): NewSaleErrors {
  return {
    member: draft.memberId ? undefined : "Choose a member to create the sale.",
    product: draft.priceId ? undefined : "Add a product to create the sale.",
    location: draft.locationId ? undefined : "Choose where the sale happens.",
  };
}

export function draftBalance(total: number, payment: DraftPayment | null): number {
  return Math.max(0, total - (payment?.amount_minor ?? 0));
}

export function discardText(option: SaleOption | undefined, payment: DraftPayment | null, currency: string): string {
  const parts = [
    option ? `the ${option.product.name}` : null,
    payment ? `the ${formatMoney(payment.amount_minor, currency)} ${PAYMENT_METHOD_LABEL[payment.method].toLowerCase()} payment` : null,
  ].filter(Boolean);
  return parts.length ? `${capitalise(parts.join(" and "))} you added will be lost.` : "The member you chose will be cleared.";
}

export function createdText(input: {
  productName: string;
  memberName: string;
  balance_minor: number;
  currency: string;
}): string {
  const due = input.balance_minor > 0 ? `${formatMoney(input.balance_minor, input.currency)} is due.` : "Paid in full.";
  return `${input.productName} for ${input.memberName}. ${due}`;
}

function capitalise(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}
