import { env } from "cloudflare:workers";
import { getRequest, setResponseStatus } from "@tanstack/react-start/server";
import { createFlowfokusClient, isErrorBody, type FlowfokusClient, type Schemas } from "@flowfokus/api";
import { parseBaseDomains, resolveSiteHost, type HostResolution } from "./host";
import type { SignedInPerson } from "./member-auth";

const DEFAULT_LOCAL_API_BASE_URL = "http://127.0.0.1:4000";

export type SitePage =
  | { kind: "gym"; organization: Schemas["PublicOrganization"]; products: Schemas["PublicProduct"][] }
  | { kind: "setup"; port: string }
  | { kind: "rejected"; reason: Extract<HostResolution, { kind: "rejected" }>["reason"] }
  | { kind: "not_found" }
  | { kind: "unavailable" };

export function currentHost(): HostResolution {
  const url = new URL(getRequest().url);
  return resolveSiteHost(url.host, {
    baseDomains: parseBaseDomains(env.SITE_BASE_DOMAINS),
    allowLocalhost: import.meta.env.DEV,
  });
}

function publicClient(slug: string, token?: string): FlowfokusClient | null {
  const baseUrl = env.API_BASE_URL?.trim() || (import.meta.env.DEV ? DEFAULT_LOCAL_API_BASE_URL : "");
  if (!baseUrl) return null;
  const clientIp = getRequest().headers.get("CF-Connecting-IP") ?? undefined;
  return createFlowfokusClient({
    baseUrl,
    organization: slug,
    ...(token ? { token } : {}),
    ...(env.WORKER_SECRET ? { workerSecret: env.WORKER_SECRET, clientIp } : {}),
  });
}

export type AccountPage =
  | { kind: "off"; reason: "sign_in_not_configured" | "sign_in_misconfigured" | "sign_in_not_verified" }
  | { kind: "signed_out" }
  | { kind: "joining"; joining: Joining }
  | { kind: "account"; person: SignedInPerson; account: Schemas["MemberAccount"] }
  | { kind: "error"; message: string };

export interface Joining {
  person: SignedInPerson;
  refusal: string | null;
}

export type JoinResult = { ok: true } | { ok: false; code: string; message: string };

const JOIN_REFUSALS = new Set(["join_refused", "email_not_verified"]);
const mustJoin = (code: string) => code === "member_not_linked" || JOIN_REFUSALS.has(code);
const refusalFor = (code: string, message: string) => (JOIN_REFUSALS.has(code) ? message : null);

async function apiCall<T>(
  run: (api: FlowfokusClient) => Promise<{ data?: { data: T }; error?: unknown; response: Response }>,
): Promise<ActionResult<T>> {
  const host = currentHost();
  if (host.kind !== "gym") return { ok: false, code: "not_found", message: "There is no site at this address." };
  const { currentAccessToken } = await import("./member-auth");
  const token = currentAccessToken();
  if (!token) return { ok: false, code: "signed_out", message: "Your session has ended. Sign in again." };
  const api = publicClient(host.slug, token);
  if (!api) return { ok: false, code: "api_not_configured", message: "The site cannot reach Flowfokus right now." };
  try {
    const outcome = await run(api);
    if (outcome.data !== undefined) return { ok: true, data: outcome.data.data };
    if (isErrorBody(outcome.error)) {
      const { code, message, details } = outcome.error.error;
      return { ok: false, code, message, ...(details ? { details } : {}) };
    }
  } catch {
    // WHY: Network failures fall through to the unreachable fallback.
  }
  return { ok: false, code: "api_unreachable", message: "Flowfokus did not respond. Try again in a moment." };
}

// WHY: A person the business already knows by their verified email never sees a join step.
async function memberCall<T>(run: Parameters<typeof apiCall<T>>[0]): Promise<ActionResult<T>> {
  const result = await apiCall(run);
  if (result.ok || result.code !== "member_not_linked") return result;
  const joined = await apiCall((api) => api.POST("/member/join", { body: {} }));
  if (joined.ok) return apiCall(run);
  return joined.code === "validation_failed" ? result : joined;
}

export async function loadAccountPage(): Promise<AccountPage> {
  const { currentMemberAccess, signedInPerson } = await import("./member-auth");
  const access = currentMemberAccess();
  if (access.kind !== "workos") return { kind: "off", reason: access.reason };
  const person = signedInPerson();
  if (!person) return { kind: "signed_out" };

  const result = await memberCall((api) => api.GET("/member/account"));
  if (result.ok) return { kind: "account", person, account: result.data };
  if (mustJoin(result.code)) return { kind: "joining", joining: { person, refusal: refusalFor(result.code, result.message) } };
  if (result.code === "signed_out" || result.code === "unauthenticated" || result.code === "invalid_token") return { kind: "signed_out" };
  return { kind: "error", message: result.message };
}

export async function joinGym(name: string): Promise<JoinResult> {
  const result = await apiCall((api) => api.POST("/member/join", { body: { name } }));
  return result.ok ? { ok: true } : { ok: false, code: result.code, message: result.message };
}

export async function currentSession(): Promise<{ signInOn: boolean; person: SignedInPerson | null }> {
  const { currentMemberAccess, signedInPerson } = await import("./member-auth");
  const signInOn = currentMemberAccess().kind === "workos" && currentHost().kind === "gym";
  return { signInOn, person: signInOn ? signedInPerson() : null };
}

export async function loadSitePage(): Promise<SitePage> {
  const host = currentHost();
  if (host.kind === "setup") {
    return { kind: "setup", port: new URL(getRequest().url).port };
  }
  if (host.kind === "rejected") {
    setResponseStatus(404);
    return { kind: "rejected", reason: host.reason };
  }

  const api = publicClient(host.slug);
  if (!api) {
    setResponseStatus(503);
    return { kind: "unavailable" };
  }

  try {
    const [organization, products] = await Promise.all([
      api.GET("/public/organization"),
      api.GET("/public/products"),
    ]);
    if (organization.data && products.data) {
      return { kind: "gym", organization: organization.data.data, products: products.data.data };
    }
    const error = organization.error ?? products.error;
    if (isErrorBody(error) && error.error.code === "not_found") {
      setResponseStatus(404);
      return { kind: "not_found" };
    }
  } catch {
    // WHY: Network failures fall through to the unavailable page.
  }
  setResponseStatus(503);
  return { kind: "unavailable" };
}

export type SchedulePage = { kind: "schedule"; schedule: Schemas["PublicSchedule"] } | { kind: "error"; message: string };

export async function loadSchedulePage(): Promise<SchedulePage> {
  const host = currentHost();
  if (host.kind !== "gym") return { kind: "error", message: "There is no site at this address." };
  const api = publicClient(host.slug);
  if (!api) return { kind: "error", message: "The site cannot reach Flowfokus right now." };
  try {
    const result = await api.GET("/public/schedule", { params: { query: { days: 14 } } });
    if (result.data) return { kind: "schedule", schedule: result.data.data };
  } catch {
    // WHY: Network failures fall through to the error state.
  }
  return { kind: "error", message: "The schedule did not load. Try again in a minute." };
}

export type OwnEntries =
  | { kind: "none" }
  | { kind: "signed_out" }
  | { kind: "joining" }
  | { kind: "error" }
  | { kind: "table"; table: Schemas["MemberPage"] };

export type AppPage = { kind: "page"; page: Schemas["PublicPage"]; own: OwnEntries } | { kind: "not_found" } | { kind: "error" };

export interface PageName {
  app: string;
  page: string;
}

async function loadOwnEntries(path: PageName): Promise<OwnEntries> {
  const gate = await memberGate();
  if (gate) return { kind: gate.kind === "signed_out" ? "signed_out" : "none" };
  // WHY: Opening a public page never links or creates an account, so this does not join like the account page does.
  const result = await apiCall((api) => api.GET("/member/pages/{app}/{page}", { params: { path } }));
  if (result.ok) return { kind: "table", table: result.data };
  if (result.code === "not_found") return { kind: "none" };
  const { kind } = await gateFor(result.code, result.message);
  return { kind: kind === "joining" || kind === "signed_out" ? kind : "error" };
}

export async function runPageAction({
  entryId,
  actionId,
  values,
  ...page
}: PageName & { entryId: string; actionId: string; values: Schemas["FormValues"] }): Promise<ActionResult<Schemas["MemberPage"]>> {
  const path = { ...page, entryId, actionId };
  return memberCall((api) => api.POST("/member/pages/{app}/{page}/entries/{entryId}/actions/{actionId}", { params: { path }, body: { values } }));
}

export async function sendPageRequest({
  values,
  ...path
}: PageName & { values: Schemas["FormValues"] }): Promise<ActionResult<Schemas["MemberPage"]>> {
  return memberCall((api) => api.POST("/member/pages/{app}/{page}/entries", { params: { path }, body: { values } }));
}

const PAGE_NAME = /^(?=.{1,60}$)[a-z0-9]+(?:[-_][a-z0-9]+)*$/;

export async function loadAppPage(path: PageName): Promise<AppPage> {
  if (!PAGE_NAME.test(path.app) || !PAGE_NAME.test(path.page)) {
    setResponseStatus(404);
    return { kind: "not_found" };
  }
  const host = currentHost();
  const api = host.kind === "gym" ? publicClient(host.slug) : null;
  try {
    const result = await api?.GET("/public/pages/{app}/{page}", { params: { path } });
    if (result?.data) {
      const page = result.data.data;
      return { kind: "page", page, own: page.has_own_entries ? await loadOwnEntries(path) : { kind: "none" } };
    }
    if (result && isErrorBody(result.error) && result.error.error.code === "not_found") {
      setResponseStatus(404);
      return { kind: "not_found" };
    }
  } catch {
    // WHY: Network failures fall through to the error state.
  }
  setResponseStatus(503);
  return { kind: "error" };
}

export async function loadPageView(path: PageName): Promise<Schemas["AppViewCode"] | null> {
  const host = currentHost();
  if (host.kind !== "gym") return null;
  const result = await publicClient(host.slug)?.GET("/public/pages/{app}/{page}/view", { params: { path } });
  return result?.data?.data ?? null;
}

type MemberGate =
  | { kind: "off" }
  | { kind: "signed_out" }
  | { kind: "joining"; joining: Joining }
  | { kind: "error"; message: string };

async function gateFor(code: string, message: string): Promise<MemberGate> {
  if (mustJoin(code)) {
    const { signedInPerson } = await import("./member-auth");
    const person = signedInPerson();
    return person ? { kind: "joining", joining: { person, refusal: refusalFor(code, message) } } : { kind: "signed_out" };
  }
  if (code === "signed_out" || code === "unauthenticated" || code === "invalid_token") return { kind: "signed_out" };
  if (code === "not_found") return { kind: "error", message: "This page was not found. It may have been removed." };
  return { kind: "error", message };
}

async function memberGate(): Promise<MemberGate | null> {
  const { currentMemberAccess, signedInPerson } = await import("./member-auth");
  if (currentMemberAccess().kind !== "workos") return { kind: "off" };
  if (!signedInPerson()) return { kind: "signed_out" };
  return null;
}

export type BookingPage = MemberGate | { kind: "options"; options: Schemas["MemberBookingOptions"] };

export async function loadBookingPage(occurrenceId: string): Promise<BookingPage> {
  const gate = await memberGate();
  if (gate) return gate;
  const result = await memberCall((api) => api.GET("/member/occurrences/{id}", { params: { path: { id: occurrenceId } } }));
  return result.ok ? { kind: "options", options: result.data } : gateFor(result.code, result.message);
}

export type ActionResult<T> =
  | { ok: true; data: T }
  | { ok: false; code: string; message: string; details?: Record<string, string[]> };

function answersBody(answers: Schemas["FormAnswerInput"][] | undefined) {
  return answers?.length ? { answers } : {};
}

export async function bookWithRight(input: {
  occurrenceId: string;
  entitlementId: string;
  answers?: Schemas["FormAnswerInput"][];
}): Promise<ActionResult<Schemas["MemberBooking"]>> {
  return memberCall((api) =>
    api.POST("/member/bookings", {
      body: { occurrence_id: input.occurrenceId, entitlement_id: input.entitlementId, ...answersBody(input.answers) },
    }),
  );
}

export async function cancelMemberBooking(bookingId: string): Promise<ActionResult<Schemas["MemberBooking"]>> {
  return memberCall((api) => api.POST("/member/bookings/{id}/cancel", { params: { path: { id: bookingId } } }));
}

export async function startCheckout(input: {
  key: string;
  priceId: string;
  occurrenceId?: string;
  quantity?: number;
  attendees?: Schemas["MemberAttendeeInput"][];
  answers?: Schemas["FormAnswerInput"][];
}): Promise<ActionResult<Schemas["Checkout"]>> {
  return memberCall((api) =>
    api.POST("/member/checkouts", {
      params: { header: { "Idempotency-Key": input.key } },
      body: {
        price_id: input.priceId,
        quantity: input.quantity ?? 1,
        ...(input.occurrenceId ? { occurrence_id: input.occurrenceId } : {}),
        ...(input.attendees ? { attendees: input.attendees } : {}),
        ...answersBody(input.answers),
      },
    }),
  );
}

export type CheckoutPage = MemberGate | { kind: "checkout"; checkout: Schemas["Checkout"] };

export async function loadCheckoutPage(checkoutId: string): Promise<CheckoutPage> {
  const gate = await memberGate();
  if (gate) return gate;
  const result = await memberCall((api) => api.GET("/member/checkouts/{id}", { params: { path: { id: checkoutId } } }));
  return result.ok ? { kind: "checkout", checkout: result.data } : gateFor(result.code, result.message);
}

export async function payTestCheckout(checkoutId: string): Promise<ActionResult<Schemas["Checkout"]>> {
  return memberCall((api) => api.POST("/member/checkouts/{id}/test_payment", { params: { path: { id: checkoutId } } }));
}

export async function cancelCheckout(checkoutId: string): Promise<ActionResult<Schemas["Checkout"]>> {
  return memberCall((api) => api.POST("/member/checkouts/{id}/cancel", { params: { path: { id: checkoutId } } }));
}
