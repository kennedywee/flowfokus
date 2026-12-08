import type { Permission, Schemas } from "@flowfokus/api";
import type { FilterField } from "@/components/parts/FilterBar";
import { type ActiveFilter, type SortState } from "@/lib/list-parts";
import { PAYMENT_METHOD_LABEL, PAYMENT_STATUS_LABEL, formatMoney, formatTime } from "../../lib/format";

export type PaymentState = "paid" | "partial" | "unpaid" | "void";
export type PaymentFact = { state: PaymentState; label: string };

export function paymentFact(sale: Schemas["Sale"]): PaymentFact {
  if (sale.voided_at || sale.payment_status === "void") return { state: "void", label: PAYMENT_STATUS_LABEL.void };
  if (sale.payment_status === "paid") return { state: "paid", label: PAYMENT_STATUS_LABEL.paid };
  if (sale.payment_status === "partially_paid") return { state: "partial", label: PAYMENT_STATUS_LABEL.partially_paid };
  return { state: "unpaid", label: PAYMENT_STATUS_LABEL.unpaid };
}

export function lineName(line: Pick<Schemas["SaleLineItem"], "product_name" | "variant_name">): string {
  return line.variant_name ? `${line.product_name} · ${line.variant_name}` : line.product_name;
}

export function saleName(sale: Pick<Schemas["Sale"], "line_items">): string {
  return sale.line_items.map((line) => (line.quantity > 1 ? `${lineName(line)} × ${line.quantity}` : lineName(line))).join(", ");
}

export type FulfillmentState = "fulfilled" | "revoked" | "waiting" | "none";
export type FulfillmentFact = { state: FulfillmentState; label: string };

export function fulfillmentFact(sale: Schemas["Sale"]): FulfillmentFact {
  const delivered = sale.line_items.flatMap((line) => (line.fulfillment ? [line.fulfillment] : []));
  if (delivered.length && delivered.every((fulfillment) => fulfillment.revoked_at)) return { state: "revoked", label: "Access revoked" };
  if (sale.fulfilled) return { state: "fulfilled", label: "Fulfilled" };
  if (sale.voided_at) return { state: "none", label: "Unfulfilled" };
  if (sale.line_items.some((line) => line.fulfillment)) return { state: "waiting", label: "Partly fulfilled" };
  return { state: "waiting", label: "Unfulfilled" };
}

export function paymentMethods(sale: Schemas["Sale"]): string | null {
  const methods = [...new Set(sale.payments.map((payment) => PAYMENT_METHOD_LABEL[payment.method]))];
  return methods.length ? methods.join(" + ") : null;
}

const PAYMENT_FILTERS: { value: PaymentState; label: string }[] = [
  { value: "unpaid", label: PAYMENT_STATUS_LABEL.unpaid },
  { value: "partial", label: PAYMENT_STATUS_LABEL.partially_paid },
  { value: "paid", label: PAYMENT_STATUS_LABEL.paid },
  { value: "void", label: PAYMENT_STATUS_LABEL.void },
];

const FULFILLMENT_FILTERS: { value: Exclude<FulfillmentState, "none">; label: string }[] = [
  { value: "waiting", label: "Unfulfilled" },
  { value: "fulfilled", label: "Fulfilled" },
  { value: "revoked", label: "Access revoked" },
];

export interface SalesFilter {
  payment: PaymentState[];
  paymentNot: boolean;
  fulfillment: FulfillmentState[];
  fulfillmentNot: boolean;
}

export interface SalesSearch {
  payment?: string;
  payment_not?: true;
  fulfillment?: string;
  fulfillment_not?: true;
  q?: string;
}

function pick<T extends string>(text: unknown, allowed: readonly T[]): T[] {
  if (typeof text !== "string") return [];
  const wanted = new Set(text.split(","));
  return allowed.filter((value) => wanted.has(value));
}

function legacyFulfillment(text: unknown): unknown {
  if (typeof text !== "string") return text;
  return text
    .split(",")
    .map((value) => (value === "delivered" ? "fulfilled" : value))
    .join(",");
}

const PAYMENT_VALUES = PAYMENT_FILTERS.map((item) => item.value);
const FULFILLMENT_VALUES = FULFILLMENT_FILTERS.map((item) => item.value);

function negation(flag: unknown, values: readonly string[]): boolean {
  return values.length > 0 && (flag === true || flag === "true" || flag === "1" || flag === 1);
}

export function readSalesSearch(search: Record<string, unknown>): SalesSearch {
  let payment = pick(search.payment, PAYMENT_VALUES);
  let paymentNot = negation(search.payment_not, payment);
  let fulfillment = pick(search.fulfillment ?? legacyFulfillment(search.delivery), FULFILLMENT_VALUES);
  let fulfillmentNot = search.fulfillment === undefined ? false : negation(search.fulfillment_not, fulfillment);
  if (search.view === "due" && !payment.length) {
    payment = ["unpaid", "partial"];
    paymentNot = false;
  }
  if (search.view === "deliver" && !payment.length && !fulfillment.length) {
    payment = ["paid"];
    fulfillment = ["waiting"];
    paymentNot = false;
    fulfillmentNot = false;
  }
  const q = typeof search.q === "string" ? search.q.trim().slice(0, 200) : "";
  return {
    ...(payment.length ? { payment: payment.join(",") } : {}),
    ...(paymentNot ? { payment_not: true as const } : {}),
    ...(fulfillment.length ? { fulfillment: fulfillment.join(",") } : {}),
    ...(fulfillmentNot ? { fulfillment_not: true as const } : {}),
    ...(q ? { q } : {}),
  };
}

export function filterFromSearch(search: SalesSearch): SalesFilter {
  const payment = pick(search.payment, PAYMENT_VALUES);
  const fulfillment = pick(search.fulfillment, FULFILLMENT_VALUES);
  return {
    payment,
    paymentNot: negation(search.payment_not, payment),
    fulfillment,
    fulfillmentNot: negation(search.fulfillment_not, fulfillment),
  };
}

export function filterSales(sales: Schemas["Sale"][], filter: SalesFilter, q = ""): Schemas["Sale"][] {
  const needle = q.trim().toLowerCase();
  return sales.filter((sale) => {
    if (filter.payment.length && filter.payment.includes(paymentFact(sale).state) === filter.paymentNot) return false;
    if (filter.fulfillment.length && filter.fulfillment.includes(fulfillmentFact(sale).state) === filter.fulfillmentNot) return false;
    if (!needle) return true;
    return [sale.number, sale.member.name, sale.member.email, ...sale.line_items.flatMap((line) => [line.product_name, line.variant_name ?? "", line.price_label])].some((text) =>
      text.toLowerCase().includes(needle),
    );
  });
}

export function factCounts(sales: Schemas["Sale"][]): Record<PaymentState | FulfillmentState, number> {
  const counts = { paid: 0, partial: 0, unpaid: 0, void: 0, fulfilled: 0, revoked: 0, waiting: 0, none: 0 };
  for (const sale of sales) {
    counts[paymentFact(sale).state] += 1;
    counts[fulfillmentFact(sale).state] += 1;
  }
  return counts;
}

export function salesFilterFields(counts: Record<PaymentState | FulfillmentState, number>): FilterField[] {
  return [
    { key: "payment", label: "Payment", options: PAYMENT_FILTERS.map((item) => ({ ...item, count: counts[item.value] })) },
    { key: "fulfillment", label: "Fulfillment", options: FULFILLMENT_FILTERS.map((item) => ({ ...item, count: counts[item.value] })) },
  ];
}

export function activeFilters(filter: SalesFilter): ActiveFilter[] {
  return [
    ...(filter.payment.length ? [{ field: "payment", values: filter.payment, negated: filter.paymentNot }] : []),
    ...(filter.fulfillment.length ? [{ field: "fulfillment", values: filter.fulfillment, negated: filter.fulfillmentNot }] : []),
  ];
}

export function searchFromFilters(filters: readonly ActiveFilter[], q: string | undefined): SalesSearch {
  const payment = filters.find((filter) => filter.field === "payment");
  const fulfillment = filters.find((filter) => filter.field === "fulfillment");
  return {
    ...(payment?.values.length ? { payment: payment.values.join(",") } : {}),
    ...(payment?.values.length && payment.negated ? { payment_not: true as const } : {}),
    ...(fulfillment?.values.length ? { fulfillment: fulfillment.values.join(",") } : {}),
    ...(fulfillment?.values.length && fulfillment.negated ? { fulfillment_not: true as const } : {}),
    ...(q ? { q } : {}),
  };
}

export const SALE_SORT_FIELDS = [
  { value: "date", label: "Date" },
  { value: "member", label: "Member" },
  { value: "amount", label: "Amount" },
] as const;

export const DEFAULT_SALE_SORT: SortState = { column: "date", direction: "desc" };

export type SaleColumnId = "date" | "fulfillment" | "method";
export const DEFAULT_SALE_COLUMNS: Record<SaleColumnId, boolean> = { date: true, fulfillment: true, method: true };

export function sortSales(sales: readonly Schemas["Sale"][], sort: SortState): Schemas["Sale"][] {
  const sign = sort.direction === "asc" ? 1 : -1;
  const compare = (a: Schemas["Sale"], b: Schemas["Sale"]) => {
    if (sort.column === "member") return a.member.name.localeCompare(b.member.name, undefined, { sensitivity: "base" });
    if (sort.column === "amount") return a.total_minor - b.total_minor;
    return Date.parse(a.purchased_at) - Date.parse(b.purchased_at);
  };
  return sales
    .map((sale, index) => ({ sale, index }))
    .sort((a, b) => sign * compare(a.sale, b.sale) || a.index - b.index)
    .map(({ sale }) => sale);
}

export function isDefaultDisplay(sort: SortState, columns: Record<SaleColumnId, boolean>): boolean {
  return (
    sort.column === DEFAULT_SALE_SORT.column &&
    sort.direction === DEFAULT_SALE_SORT.direction &&
    (Object.keys(DEFAULT_SALE_COLUMNS) as SaleColumnId[]).every((id) => columns[id] === DEFAULT_SALE_COLUMNS[id])
  );
}

function dayKey(date: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, dateStyle: "short" }).format(date);
}

export function shortSaleDate(iso: string, timeZone: string, now: Date = new Date()): string {
  const date = new Date(iso);
  const day = dayKey(date, timeZone);
  if (day === dayKey(now, timeZone)) return `Today ${formatTime(iso, timeZone)}`;
  if (day === dayKey(new Date(now.getTime() - 86_400_000), timeZone)) return `Yesterday ${formatTime(iso, timeZone)}`;
  const year = (value: Date) => new Intl.DateTimeFormat("en-MY", { timeZone, year: "numeric" }).format(value);
  return new Intl.DateTimeFormat("en-MY", {
    timeZone,
    day: "numeric",
    month: "short",
    ...(year(date) === year(now) ? {} : { year: "numeric" }),
  }).format(date);
}

export function refundablePayments(sale: Schemas["Sale"]): Schemas["Payment"][] {
  return sale.payments.filter((payment) => payment.amount_minor > payment.refunded_minor);
}

type FulfillAction = "ready" | "early" | "blocked";

export interface SaleActions {
  pay: boolean;
  fulfill: FulfillAction | null;
  refund: boolean;
  void: boolean;
  revoke: boolean;
}

export function saleActions(sale: Schemas["Sale"], can: (permission: Permission) => boolean): SaleActions {
  const open = !sale.voided_at;
  const kept = sale.paid_minor - sale.refunded_minor;
  let fulfill: FulfillAction | null = null;
  const delivered = sale.line_items.flatMap((line) => (line.fulfillment ? [line.fulfillment] : []));
  if (open && !sale.fulfilled && can("purchases:fulfill")) {
    fulfill = sale.balance_minor === 0 ? "ready" : can("purchases:fulfill_unpaid") ? "early" : "blocked";
  }
  return {
    pay: open && sale.balance_minor > 0 && can("payments:create"),
    fulfill,
    refund: can("purchases:refund") && refundablePayments(sale).length > 0,
    void: open && delivered.length === 0 && kept === 0 && can("purchases:void"),
    revoke: delivered.some((fulfillment) => !fulfillment.revoked_at) && can("memberships:revoke"),
  };
}

type SaleEventTone = "good" | "critical" | "neutral";

export interface SaleEvent {
  id: string;
  at: string;
  tone: SaleEventTone;
  text: string;
}

export function saleActivity(sale: Schemas["Sale"]): SaleEvent[] {
  const money = (minor: number) => formatMoney(minor, sale.currency);
  const events: SaleEvent[] = [
    {
      id: `sale-${sale.id}`,
      at: sale.purchased_at,
      tone: "neutral",
      text: `${sale.channel === "online" ? "Bought online" : "Sold"} · ${money(sale.total_minor)}`,
    },
  ];
  for (const payment of sale.payments) {
    const how = payment.method === "online" ? "online" : `by ${PAYMENT_METHOD_LABEL[payment.method].toLowerCase()}`;
    events.push({ id: `payment-${payment.id}`, at: payment.received_at, tone: "neutral", text: `Paid ${money(payment.amount_minor)} ${how}` });
  }
  for (const refund of sale.refunds) {
    events.push({ id: `refund-${refund.id}`, at: refund.refunded_at, tone: "critical", text: `Refunded ${money(refund.amount_minor)} · ${refund.reason}` });
  }
  const named = sale.line_items.length > 1;
  for (const line of sale.line_items) {
    const { fulfillment } = line;
    if (!fulfillment) continue;
    const item = named ? ` · ${lineName(line)}` : "";
    events.push({
      id: `fulfillment-${fulfillment.id}`,
      at: fulfillment.fulfilled_at,
      tone: "good",
      text: fulfillment.early
        ? `Fulfilled before full payment${item} · ${money(fulfillment.unpaid_minor)} was due · ${fulfillment.early_reason ?? ""}`.replace(/ · $/, "")
        : `Fulfilled${item}`,
    });
    if (fulfillment.revoked_at) {
      events.push({
        id: `revoke-${fulfillment.id}`,
        at: fulfillment.revoked_at,
        tone: "critical",
        text: `Access revoked${item}${fulfillment.revoke_reason ? ` · ${fulfillment.revoke_reason}` : ""}`,
      });
    }
  }
  if (sale.voided_at) {
    events.push({ id: `void-${sale.id}`, at: sale.voided_at, tone: "critical", text: `Voided${sale.void_reason ? ` · ${sale.void_reason}` : ""}` });
  }
  return events
    .map((event, index) => ({ event, index }))
    .sort((a, b) => Date.parse(b.event.at) - Date.parse(a.event.at) || b.index - a.index)
    .map(({ event }) => event);
}
