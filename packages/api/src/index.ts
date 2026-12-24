import createClient, { type Client, type Middleware } from "openapi-fetch";
import type { components, operations, paths } from "./schema.d.ts";

export type { components, operations, paths };
export { changeText } from "./app-changes.ts";
export { findRecordKind, PROGRAM_KIND_NAME, RECORD_KINDS, type RecordKind, type RecordName } from "./records.ts";
export {
  type ArrangedSection,
  arrangeSections,
  RECORD_PAGE_NAMES,
  RECORD_PAGES,
  type RecordPageName,
  type RecordPageSection,
} from "./record-pages.ts";
export {
  isTagProp,
  isViewEvent,
  loadsFile,
  readViewCss,
  SITE_VIEW_PAGES,
  type SiteViewPage,
  scopeClasses,
  VIEW_APP,
  VIEW_HOOKS,
  VIEW_ICONS,
  VIEW_KIT,
  VIEW_MODULE,
  VIEW_PAGES,
  VIEW_SHARED_PROPS,
  VIEW_TAGS,
  type ViewAppCall,
  type ViewComponent,
  type ViewHook,
  type ViewIcon,
  type ViewPage,
} from "./view-kit.ts";
export { listDays, nowIn } from "./view-days.ts";
export { VIEW_FRAME_PATH, viewFrameHeaders, viewFramePage } from "./view-frame.ts";
export { formProblems, toFormValues, type FormDraft } from "./forms.ts";

export type Schemas = components["schemas"];
export type ErrorBody = Schemas["ErrorResponse"]["error"];
export type ErrorCode = Schemas["ErrorCode"];
export type Permission = Schemas["Permission"];

export type FlowfokusClient = Client<paths>;

export interface FlowfokusClientOptions {
  baseUrl: string;
  organization?: string;
  token?: string | (() => string | undefined | Promise<string | undefined>);
  workerSecret?: string;
  clientIp?: string;
  fetch?: typeof globalThis.fetch;
  headers?: Record<string, string>;
}

export function createFlowfokusClient(options: FlowfokusClientOptions): FlowfokusClient {
  const headers: Record<string, string> = { Accept: "application/json", ...options.headers };
  if (options.organization) headers["Flowfokus-Organization"] = options.organization;
  if (options.workerSecret) {
    headers["Flowfokus-Worker-Secret"] = options.workerSecret;
    if (options.clientIp) headers["Flowfokus-Client-IP"] = options.clientIp;
  }

  const client = createClient<paths>({
    baseUrl: options.baseUrl.replace(/\/+$/, ""),
    headers,
    ...(options.fetch ? { fetch: options.fetch } : {}),
  });

  const { token } = options;
  if (token !== undefined) {
    const auth: Middleware = {
      async onRequest({ request }) {
        const value = typeof token === "function" ? await token() : token;
        if (value) request.headers.set("Authorization", `Bearer ${value}`);
        return request;
      },
    };
    client.use(auth);
  }

  return client;
}

export function newIdempotencyKey(): string {
  return globalThis.crypto.randomUUID();
}

export function isErrorBody(value: unknown): value is Schemas["ErrorResponse"] {
  return (
    typeof value === "object" &&
    value !== null &&
    "error" in value &&
    typeof (value as { error: unknown }).error === "object" &&
    (value as { error: { code?: unknown } }).error !== null &&
    typeof (value as { error: { code?: unknown } }).error.code === "string"
  );
}

export function formatMoney(amountMinor: number, currency: string, locale = "en-MY"): string {
  const format = new Intl.NumberFormat(locale, { style: "currency", currency });
  const digits = format.resolvedOptions().maximumFractionDigits ?? 2;
  return format.format(amountMinor / 10 ** digits);
}
