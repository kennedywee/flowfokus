import type { Schemas } from "@flowfokus/api";
import { BOOKING_STATUS_LABEL, PAYMENT_METHOD_LABEL, formatBenefitUsage, formatMoney } from "../../lib/format";
import { fulfillmentFact, lineName, paymentFact, saleName, type FulfillmentState, type PaymentState } from "../sales/facts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export function formatSpan(ms: number): string {
  const span = Math.max(0, ms);
  if (span >= DAY) {
    const days = Math.floor(span / DAY);
    const hours = Math.floor((span % DAY) / HOUR);
    return hours ? `${days}d ${hours}h` : `${days}d`;
  }
  if (span >= HOUR) {
    const hours = Math.floor(span / HOUR);
    const minutes = Math.floor((span % HOUR) / MINUTE);
    return minutes ? `${hours}h ${minutes}m` : `${hours}h`;
  }
  return span >= MINUTE ? `${Math.floor(span / MINUTE)}m` : "under 1m";
}

export type PeriodState = "current" | "upcoming" | "ended" | "revoked";

export function periodState(period: Schemas["MembershipPeriod"], now: number): { state: PeriodState; left: number } {
  const starts = Date.parse(period.starts_at);
  const ends = Date.parse(period.ends_at);
  if (period.revoked_at) return { state: "revoked", left: 0 };
  if (now >= ends) return { state: "ended", left: 0 };
  if (now < starts) return { state: "upcoming", left: 1 };
  return { state: "current", left: (ends - now) / (ends - starts) };
}

export function periodText(period: Schemas["MembershipPeriod"], now: number, formatDate: (iso: string) => string): string {
  const { state } = periodState(period, now);
  switch (state) {
    case "revoked":
      return "Revoked";
    case "ended":
      return `Ended ${formatDate(period.ends_at)}`;
    case "upcoming":
      return `Starts in ${formatSpan(Date.parse(period.starts_at) - now)}`;
    case "current":
      return `Ends in ${formatSpan(Date.parse(period.ends_at) - now)}`;
  }
}

export function orderPeriods(periods: Schemas["MembershipPeriod"][], now: number) {
  const live = (period: Schemas["MembershipPeriod"]) => {
    const { state } = periodState(period, now);
    return state === "current" || state === "upcoming";
  };
  const newestFirst = [...periods].reverse();
  return { active: newestFirst.filter(live), rest: newestFirst.filter((period) => !live(period)) };
}

function sumByCurrency(items: { minor: number; currency: string }[]): string[] {
  const totals = new Map<string, number>();
  for (const { minor, currency } of items) totals.set(currency, (totals.get(currency) ?? 0) + minor);
  return [...totals].filter(([, minor]) => minor !== 0).map(([currency, minor]) => formatMoney(minor, currency));
}

export function totalPaid(sales: Schemas["Sale"][]): string[] {
  return sumByCurrency(sales.map((sale) => ({ minor: sale.paid_minor - sale.refunded_minor, currency: sale.currency })));
}

export function balanceDue(sales: Schemas["Sale"][]): string[] {
  return sumByCurrency(
    sales.filter((sale) => !sale.voided_at).map((sale) => ({ minor: sale.balance_minor, currency: sale.currency })),
  );
}

export function isUpcoming(booking: Schemas["Booking"], now: number): boolean {
  return (booking.status === "confirmed" || booking.status === "held") && Date.parse(booking.starts_at) > now;
}

type ActivityTone = "good" | "critical" | "neutral";

export interface ActivityEvent {
  id: string;
  at: string;
  tone: ActivityTone;
  text: string;
}

export function memberActivity(
  { member, sales }: { member: Schemas["MemberDetail"]; sales: Schemas["Sale"][] },
  _locationName: (id: string | null) => string,
): ActivityEvent[] {
  const events: ActivityEvent[] = [];

  for (const sale of sales) {
    const product = saleName(sale);
    events.push({ id: `sale-${sale.id}`, at: sale.purchased_at, tone: "neutral", text: `Sold ${product} · ${formatMoney(sale.total_minor, sale.currency)}` });
    for (const payment of sale.payments) {
      events.push({
        id: `payment-${payment.id}`,
        at: payment.received_at,
        tone: "neutral",
        text: `Paid ${formatMoney(payment.amount_minor, payment.currency)} ${payment.method === "online" ? "online" : `by ${PAYMENT_METHOD_LABEL[payment.method].toLowerCase()}`} · ${product}`,
      });
    }
    for (const line of sale.line_items) {
      const { fulfillment } = line;
      if (!fulfillment) continue;
      const name = sale.line_items.length > 1 ? lineName(line) : product;
      events.push({
        id: `fulfillment-${fulfillment.id}`,
        at: fulfillment.fulfilled_at,
        tone: "neutral",
        text: `${name} fulfilled${fulfillment.early ? " before full payment" : ""}`,
      });
      if (fulfillment.revoked_at) {
        events.push({ id: `revoke-${fulfillment.id}`, at: fulfillment.revoked_at, tone: "critical", text: `${name} access revoked` });
      }
    }
    for (const refund of sale.refunds) {
      events.push({ id: `refund-${refund.id}`, at: refund.refunded_at, tone: "neutral", text: `Refunded ${formatMoney(refund.amount_minor, refund.currency)} · ${product}` });
    }
    if (sale.voided_at) {
      events.push({ id: `void-${sale.id}`, at: sale.voided_at, tone: "critical", text: `Sale of ${product} voided` });
    }
  }

  for (const booking of member.bookings) {
    const program = booking.program.name;
    if (booking.confirmed_at) {
      events.push({ id: `booking-${booking.id}`, at: booking.confirmed_at, tone: "neutral", text: `Booked ${program}` });
    }
    if (booking.attended_at) {
      events.push({ id: `attended-${booking.id}`, at: booking.attended_at, tone: "good", text: `${BOOKING_STATUS_LABEL.attended} ${program}` });
    }
    if (booking.cancelled_at) {
      events.push({ id: `cancelled-${booking.id}`, at: booking.cancelled_at, tone: "neutral", text: `Booking for ${program} cancelled` });
    }
  }

  events.push({ id: `joined-${member.id}`, at: member.created_at, tone: "neutral", text: "Added as a member" });
  return events.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}

type HoldTone = "good" | "warning" | "critical" | "neutral";

type HoldStatus =
  | { kind: "time"; tone: HoldTone; fraction: number; text: string }
  | { kind: "credit"; left: number; total: number }
  | { kind: "text"; text: string };

export interface HoldRow {
  id: string;
  title: string;
  sub: string;
  saleId: string | null;
  status: HoldStatus;
  live: boolean;
}

export function holdRows(
  member: Schemas["MemberDetail"],
  sales: Schemas["Sale"][],
  now: number,
  shortDate: (iso: string) => string,
  locationName: (id: string | null) => string,
): HoldRow[] {
  const productName = (saleId: string) => {
    const line = sales.find((sale) => sale.id === saleId)?.line_items.find((line) => line.terms.kind === "membership");
    return line ? lineName(line) : "Membership period";
  };
  const { active, rest } = orderPeriods(member.membership?.periods ?? [], now);
  const period = (item: Schemas["MembershipPeriod"], live: boolean): HoldRow => {
    const { state, left } = periodState(item, now);
    const tone: HoldTone = state === "current" ? "good" : state === "revoked" ? "critical" : "neutral";
    return {
      id: `period-${item.id}`,
      title: productName(item.sale_id),
      sub: `Membership, ${shortDate(item.starts_at)} – ${shortDate(item.ends_at)}`,
      saleId: item.sale_id,
      status: { kind: "time", tone, fraction: state === "upcoming" ? 0 : left, text: periodText(item, now, shortDate) },
      live,
    };
  };
  const rights: HoldRow[] = member.entitlements
    .filter((right) => right.occurrence_id === null)
    .map((right) => {
      const status: HoldStatus = !right.active
        ? { kind: "time", tone: "neutral", fraction: 0, text: `Starts ${shortDate(right.starts_at)}` }
        : right.usage_limit !== null && right.remaining !== null
          ? { kind: "credit", left: right.remaining, total: right.usage_limit }
          : { kind: "text", text: formatBenefitUsage(right) };
      return {
        id: `right-${right.id}`,
        title: right.name,
        sub: `Access, ${shortDate(right.starts_at)} – ${shortDate(right.ends_at)} · ${locationName(right.location_id)}`,
        saleId: null,
        status,
        live: true,
      };
    });
  return [...active.map((item) => period(item, true)), ...rights, ...rest.map((item) => period(item, false))];
}

export function visibleHolds(rows: HoldRow[]): HoldRow[] {
  const live = rows.filter((row) => row.live);
  return live.length ? live : rows.slice(0, 1);
}

export interface SaleMark {
  kind: "paid" | "partlyPaid" | "unpaid" | "fulfilled" | "unfulfilled";
  tone: "good" | "warning" | "critical" | "neutral";
  label: string;
}

const PAYMENT_MARK: Record<PaymentState, Omit<SaleMark, "label">> = {
  paid: { kind: "paid", tone: "good" },
  partial: { kind: "partlyPaid", tone: "warning" },
  unpaid: { kind: "unpaid", tone: "critical" },
  void: { kind: "unpaid", tone: "neutral" },
};

const FULFILLMENT_MARK: Record<FulfillmentState, Omit<SaleMark, "label">> = {
  fulfilled: { kind: "fulfilled", tone: "good" },
  waiting: { kind: "unfulfilled", tone: "neutral" },
  revoked: { kind: "unfulfilled", tone: "critical" },
  none: { kind: "unfulfilled", tone: "neutral" },
};

export function saleMarks(sale: Schemas["Sale"]): { payment: SaleMark; fulfillment: SaleMark } {
  const payment = paymentFact(sale);
  const fulfillment = fulfillmentFact(sale);
  return {
    payment: { ...PAYMENT_MARK[payment.state], label: payment.label },
    fulfillment: { ...FULFILLMENT_MARK[fulfillment.state], label: fulfillment.label },
  };
}
