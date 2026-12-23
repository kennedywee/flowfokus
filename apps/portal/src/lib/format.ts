import { formatMoney, type Schemas } from "@flowfokus/api";
import type { Failure } from "./result";

export { formatMoney };

const LOCALE = "en-MY";

export function formatDateTime(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat(LOCALE, { timeZone, dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));
}

export function formatDate(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat(LOCALE, { timeZone, dateStyle: "medium" }).format(new Date(iso));
}

export function formatTime(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat(LOCALE, { timeZone, timeStyle: "short" }).format(new Date(iso));
}

export function formatWhen(iso: string, timeZone: string, now: Date = new Date()): string {
  const day = new Intl.DateTimeFormat("en-CA", { timeZone, dateStyle: "short" });
  return day.format(new Date(iso)) === day.format(now) ? formatTime(iso, timeZone) : formatDateTime(iso, timeZone);
}

export function formatDuration(days: number | null): string {
  if (days === null) return "One booked session";
  if (days === 7) return "7 days (1 week)";
  return days === 1 ? "1 day" : `${days} days`;
}

function formatUsage(limit: number | null): string {
  if (limit === null) return "Unlimited visits";
  return limit === 1 ? "1 visit per period" : `${limit} visits per period`;
}

export const PROGRAM_KIND_LABEL: Record<Schemas["ProgramKind"], string> = {
  group_class: "Group class",
  event: "Event",
  appointment: "Appointment",
};

export const PROGRAM_KIND_PLURAL: Record<Schemas["ProgramKind"], string> = {
  group_class: "group classes",
  event: "events",
  appointment: "appointments",
};

export const PRODUCT_KIND_LABEL: Record<Schemas["ProductKind"], string> = {
  membership: "Membership",
  pass: "Pass",
  ticket: "Ticket",
};

export function formatBenefitUsage(benefit: { kind: Schemas["BenefitKind"]; usage_limit: number | null }): string {
  if (benefit.kind === "gym_access") return formatUsage(benefit.usage_limit);
  if (benefit.usage_limit === null) return "Unlimited bookings";
  return benefit.usage_limit === 1 ? "1 booking" : `${benefit.usage_limit} bookings`;
}

export function formatProgramScope(
  scope: { kind: Schemas["BenefitKind"]; program_ids: string[]; program_kind: Schemas["ProgramKind"] | null },
  programName: (id: string) => string,
): string | null {
  if (scope.kind !== "program_access") return null;
  if (scope.program_ids.length) return scope.program_ids.map(programName).join(", ");
  if (scope.program_kind) return `All ${PROGRAM_KIND_PLURAL[scope.program_kind]}`;
  return "Every program";
}

export const PAYMENT_METHOD_LABEL: Record<Schemas["PaymentMethod"], string> = {
  cash: "Cash",
  bank_transfer: "Bank transfer",
  online: "Online",
};

export const BOOKING_STATUS_LABEL: Record<Schemas["BookingStatus"], string> = {
  held: "Held for payment",
  confirmed: "Booked",
  attended: "Attended",
  cancelled: "Cancelled",
  expired: "Hold expired",
};

export const PAYMENT_STATUS_LABEL: Record<Schemas["PaymentStatus"], string> = {
  unpaid: "Unpaid",
  partially_paid: "Part paid",
  paid: "Paid",
  void: "Void",
};

export function failureMessage(error: Failure): string {
  switch (error.code) {
    case "access_unavailable":
      return "Staff sign-in is not available, so this action is turned off.";
    case "api_not_configured":
      return "This portal is not set up yet. Ask your administrator.";
    case "api_unreachable":
      return "Check the connection, then try again.";
    case "organization_mismatch":
      return "You do not have staff access to this organization.";
    case "version_conflict":
      return "Someone else changed this. Open it again to see the latest version.";
    case "action_unavailable":
      return "Someone else changed this entry. It no longer offers this action.";
    case "forbidden":
      return "Your role does not allow this action.";
    case "not_found":
      return "This record was not found in this organization.";
    case "assistant_busy":
      return "The assistant is still answering. Wait for it, or stop it.";
    case "assistant_change_closed":
      return "This change was already answered. Ask the assistant to prepare it again.";
    case "assistant_budget_spent":
      return "Your business used its assistant budget for this month.";
    case "assistant_unavailable":
      return "The assistant is not connected yet.";
    case "unauthenticated":
    case "invalid_token":
      return "Your sign-in is not valid. Sign in again.";
    case "auth_not_configured":
    case "auth_unavailable":
      return "Sign-in can't be checked right now. Try again in a moment.";
    case "database_unavailable":
    case "internal_error":
      return "Something went wrong on our side. Try again in a moment.";
    case "workos_unavailable":
      return "Staff sign-in is not answering. Try again in a moment.";
    case "idempotency_key_reused":
      return "This form was already sent with different values. Reload the page and try again.";
    case "signed_out":
    case "organization_required":
    case "bad_request":
    case "idempotency_key_required":
    case "price_unavailable":
    case "renewal_unavailable":
    case "sale_voided":
    case "sale_not_voidable":
    case "refund_exceeds_payment":
    case "sale_not_delivered":
    case "email_not_verified":
    case "join_refused":
    case "member_not_linked":
    case "staff_change_refused":
    case "workos_rejected":
    case "overpayment":
    case "sale_not_paid":
    case "schedule_invalid":
    case "occurrence_full":
    case "occurrence_unavailable":
    case "booking_not_allowed":
    case "sale_not_allowed":
    case "occurrence_required":
    case "attendees_invalid":
    case "last_variant":
    case "answers_invalid":
    case "action_refused":
    case "code_failed":
    case "code_unavailable":
    case "checkout_closed":
    case "payments_unavailable":
    case "rate_limited":
    case "validation_failed":
    case "invalid_input":
    case "unexpected_response":
      return error.message;
  }
  return error.message;
}

export function currencyDigits(currency: string): number {
  return new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 2;
}

export function currencySymbol(currency: string): string {
  return new Intl.NumberFormat(LOCALE, { style: "currency", currency }).formatToParts(0).find((part) => part.type === "currency")?.value ?? currency;
}

export function parseAmountToMinor(text: string, currency: string): number | null {
  const digits = currencyDigits(currency);
  const value = text.trim().replace(/,/g, "");
  const pattern = digits > 0 ? new RegExp(`^\\d+(?:\\.\\d{1,${digits}})?$`) : /^\d+$/;
  if (!pattern.test(value)) return null;
  const [whole = "0", fraction = ""] = value.split(".");
  const minor = Number(whole) * 10 ** digits + Number(fraction.padEnd(digits, "0") || "0");
  return Number.isSafeInteger(minor) ? minor : null;
}

export function minorToInput(minor: number, currency: string): string {
  const digits = currencyDigits(currency);
  return (minor / 10 ** digits).toFixed(digits);
}
