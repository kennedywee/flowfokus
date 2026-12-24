import { createServerFn } from "@tanstack/react-start";
import type { Schemas } from "@flowfokus/api";
import {
  bookWithRight,
  cancelCheckout,
  cancelMemberBooking,
  currentSession,
  joinGym,
  loadAccountPage,
  loadAppPage,
  loadBookingPage,
  loadPageView,
  loadCheckoutPage,
  loadSchedulePage,
  loadSitePage,
  payTestCheckout,
  runPageAction,
  sendPageRequest,
  startCheckout,
  type AccountPage,
  type AppPage,
  type BookingPage,
  type CheckoutPage,
  type JoinResult,
  type PageName,
  type SchedulePage,
  type SitePage,
} from "../server/site";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function uuid(value: unknown, name: string): string {
  if (typeof value !== "string" || !UUID.test(value)) throw new Error(`Invalid ${name}`);
  return value.toLowerCase();
}

function object(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error("Expected an object");
  return value as Record<string, unknown>;
}

export const getSitePage = createServerFn({ method: "GET" }).handler(async (): Promise<SitePage> => loadSitePage());

export const getSession = createServerFn({ method: "GET" }).handler(async () => currentSession());

export const getAccountPage = createServerFn({ method: "GET" }).handler(async (): Promise<AccountPage> => loadAccountPage());

export const submitJoin = createServerFn({ method: "POST" })
  .validator((input: { name: string }) => {
    const { name } = object(input);
    if (typeof name !== "string" || !name.trim() || name.length > 200) throw new Error("Invalid name");
    return { name: name.trim() };
  })
  .handler(async ({ data }): Promise<JoinResult> => joinGym(data.name));

export const getSchedulePage = createServerFn({ method: "GET" }).handler(async (): Promise<SchedulePage> => loadSchedulePage());

export const getBookingPage = createServerFn({ method: "GET" })
  .validator((input: { occurrenceId: string }) => ({ occurrenceId: uuid(object(input).occurrenceId, "time") }))
  .handler(async ({ data }): Promise<BookingPage> => loadBookingPage(data.occurrenceId));

function pageName(value: Record<string, unknown>): PageName {
  const { app, page } = value;
  if (typeof app !== "string" || typeof page !== "string") throw new Error("Invalid page");
  return { app, page };
}

export const getAppPage = createServerFn({ method: "GET" })
  .validator((input: PageName) => pageName(object(input)))
  .handler(async ({ data }): Promise<AppPage> => loadAppPage(data));

export const getPageView = createServerFn({ method: "GET" })
  .validator((input: PageName) => pageName(object(input)))
  .handler(async ({ data }) => loadPageView(data));

type Answers = Schemas["FormAnswerInput"][];

function answer(value: unknown): Schemas["FormValues"][string] {
  if (typeof value === "boolean" || (typeof value === "number" && Number.isFinite(value))) return value;
  if (typeof value === "string" && value.length <= 5000) return value;
  if (Array.isArray(value) && value.length <= 30 && value.every((item) => typeof item === "string" && item.length <= 100)) {
    return value as string[];
  }
  throw new Error("Invalid answer");
}

function formValues(value: unknown): Schemas["FormValues"] {
  const values = Object.entries(object(value));
  if (values.length > 20) throw new Error("Invalid answers");
  return Object.fromEntries(values.map(([id, given]) => [id, answer(given)]));
}

export const submitPageAction = createServerFn({ method: "POST" })
  .validator((input: PageName & { entryId: string; actionId: string; values: Schemas["FormValues"] }) => {
    const value = object(input);
    if (typeof value.actionId !== "string" || !value.actionId || value.actionId.length > 100) throw new Error("Invalid action");
    return { ...pageName(value), entryId: uuid(value.entryId, "entry"), actionId: value.actionId, values: formValues(value.values) };
  })
  .handler(async ({ data }) => runPageAction(data));

export const submitPageRequest = createServerFn({ method: "POST" })
  .validator((input: PageName & { values: Schemas["FormValues"] }) => {
    const value = object(input);
    return { ...pageName(value), values: formValues(value.values) };
  })
  .handler(async ({ data }) => sendPageRequest(data));

function answers(value: unknown): Answers | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length > 50) throw new Error("Invalid answers");
  return value.map((item) => {
    const entry = object(item);
    if (typeof entry.version !== "string" || entry.version.length > 100) throw new Error("Invalid answers");
    return { form_id: uuid(entry.form_id, "form"), version: entry.version, values: formValues(entry.values) };
  });
}

export const submitBooking = createServerFn({ method: "POST" })
  .validator((input: { occurrenceId: string; entitlementId: string; answers?: Answers }) => {
    const value = object(input);
    return {
      occurrenceId: uuid(value.occurrenceId, "time"),
      entitlementId: uuid(value.entitlementId, "pass"),
      answers: answers(value.answers),
    };
  })
  .handler(async ({ data }) => bookWithRight(data));

export const submitBookingCancel = createServerFn({ method: "POST" })
  .validator((input: { bookingId: string }) => ({ bookingId: uuid(object(input).bookingId, "booking") }))
  .handler(async ({ data }) => cancelMemberBooking(data.bookingId));

function attendees(value: unknown): Schemas["MemberAttendeeInput"][] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length < 1 || value.length > 10) throw new Error("Invalid attendees");
  return value.map((item): Schemas["MemberAttendeeInput"] => {
    const entry = object(item);
    if (entry.self === true) return { self: true };
    const name = typeof entry.guest_name === "string" ? entry.guest_name.trim() : "";
    if (!name || name.length > 200) throw new Error("Invalid guest name");
    const email = typeof entry.guest_email === "string" && entry.guest_email.trim() ? entry.guest_email.trim() : null;
    if (email && email.length > 320) throw new Error("Invalid guest email");
    return { guest_name: name, guest_email: email };
  });
}

export const submitCheckout = createServerFn({ method: "POST" })
  .validator((input: { key: string; priceId: string; occurrenceId?: string; quantity?: number; attendees?: Schemas["MemberAttendeeInput"][]; answers?: Answers }) => {
    const value = object(input);
    const quantity = value.quantity === undefined ? undefined : Number(value.quantity);
    if (quantity !== undefined && (!Number.isInteger(quantity) || quantity < 1 || quantity > 10)) throw new Error("Invalid quantity");
    const list = attendees(value.attendees);
    return {
      key: uuid(value.key, "key"),
      priceId: uuid(value.priceId, "price"),
      ...(value.occurrenceId === undefined ? {} : { occurrenceId: uuid(value.occurrenceId, "time") }),
      ...(quantity === undefined ? {} : { quantity }),
      ...(list ? { attendees: list } : {}),
      answers: answers(value.answers),
    };
  })
  .handler(async ({ data }) => startCheckout(data));

export const getCheckoutPage = createServerFn({ method: "GET" })
  .validator((input: { checkoutId: string }) => ({ checkoutId: uuid(object(input).checkoutId, "checkout") }))
  .handler(async ({ data }): Promise<CheckoutPage> => loadCheckoutPage(data.checkoutId));

export const submitTestPayment = createServerFn({ method: "POST" })
  .validator((input: { checkoutId: string }) => ({ checkoutId: uuid(object(input).checkoutId, "checkout") }))
  .handler(async ({ data }) => payTestCheckout(data.checkoutId));

export const submitCheckoutCancel = createServerFn({ method: "POST" })
  .validator((input: { checkoutId: string }) => ({ checkoutId: uuid(object(input).checkoutId, "checkout") }))
  .handler(async ({ data }) => cancelCheckout(data.checkoutId));
