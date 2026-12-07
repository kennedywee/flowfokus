const MIN_COOKIE_PASSWORD_LENGTH = 32;

// WHY: Browsers accept __Host- cookies only with Secure, so plain-HTTP dev uses the bare cookie name.
export const SESSION_COOKIE = "__Host-hf_session";
export const LOCAL_SESSION_COOKIE = "hf_session";

export const CALLBACK_PATH = "/callback";

export interface SiteEnv {
  API_BASE_URL?: string;
  SITE_BASE_DOMAINS?: string;
  WORKER_SECRET?: string;
  WORKOS_CLIENT_ID?: string;
  WORKOS_API_KEY?: string;
  WORKOS_REDIRECT_URI?: string;
  WORKOS_COOKIE_PASSWORD?: string;
  WORKOS_VERIFIED?: string;
  WORKOS_API_HOSTNAME?: string;
  WORKOS_API_PORT?: string;
  WORKOS_API_HTTPS?: string;
  WORKOS_BROWSER_URL?: string;
}

export type SignInOffReason = "sign_in_not_configured" | "sign_in_misconfigured" | "sign_in_not_verified";

export type MemberAccess = { kind: "workos" } | { kind: "unavailable"; reason: SignInOffReason };

export interface AccessInput {
  dev: boolean;
  env: SiteEnv;
}

function isUrl(value: string | undefined, protocol?: string): boolean {
  try {
    const url = new URL(value ?? "");
    return protocol ? url.protocol === protocol : true;
  } catch {
    return false;
  }
}

export function resolveMemberAccess({ dev, env }: AccessInput): MemberAccess {
  if (!env.WORKOS_CLIENT_ID || !env.WORKOS_COOKIE_PASSWORD || !env.WORKOS_REDIRECT_URI) {
    return { kind: "unavailable", reason: "sign_in_not_configured" };
  }
  if (env.WORKOS_COOKIE_PASSWORD.length < MIN_COOKIE_PASSWORD_LENGTH || !isUrl(env.WORKOS_REDIRECT_URI)) {
    return { kind: "unavailable", reason: "sign_in_misconfigured" };
  }
  if (dev) return { kind: "workos" };

  if (!env.WORKOS_API_KEY || !isUrl(env.WORKOS_REDIRECT_URI, "https:")) return { kind: "unavailable", reason: "sign_in_misconfigured" };
  if (env.WORKOS_VERIFIED !== "true") return { kind: "unavailable", reason: "sign_in_not_verified" };
  return { kind: "workos" };
}

export function workosSetting(name: string, { dev, env }: AccessInput): string | undefined {
  switch (name) {
    case "WORKOS_CLIENT_ID":
    case "WORKOS_API_KEY":
    case "WORKOS_REDIRECT_URI":
    case "WORKOS_COOKIE_PASSWORD":
      return env[name] || undefined;
    case "WORKOS_COOKIE_NAME":
      return isUrl(env.WORKOS_REDIRECT_URI, "https:") ? SESSION_COOKIE : LOCAL_SESSION_COOKIE;
    case "WORKOS_COOKIE_SAME_SITE":
      return "lax";
    case "WORKOS_API_HOSTNAME":
    case "WORKOS_API_PORT":
    case "WORKOS_API_HTTPS":
      return dev ? env[name] || undefined : undefined;
    default:
      return undefined;
  }
}

export function gymAuthOrigins(requestUrl: string, { dev, env }: AccessInput): { redirectUri: string; home: string } | null {
  const current = new URL(requestUrl);
  if (!dev && current.protocol !== "https:") return null;
  if (dev) {
    if (!isUrl(env.WORKOS_REDIRECT_URI)) return null;
    const configured = new URL(env.WORKOS_REDIRECT_URI ?? "");
    if (current.protocol !== configured.protocol || current.port !== configured.port) return null;
  }
  return { redirectUri: new URL(CALLBACK_PATH, current.origin).toString(), home: new URL("/", current.origin).toString() };
}

export function toBrowserUrl(url: string, { dev, env }: AccessInput): string {
  if (!dev || !env.WORKOS_BROWSER_URL || !env.WORKOS_API_HOSTNAME) return url;
  const scheme = env.WORKOS_API_HTTPS === "false" ? "http:" : "https:";
  const internal = new URL(`${scheme}//${env.WORKOS_API_HOSTNAME}${env.WORKOS_API_PORT ? `:${env.WORKOS_API_PORT}` : ""}`);
  const target = new URL(url);
  if (target.origin !== internal.origin) return url;
  const browser = new URL(env.WORKOS_BROWSER_URL);
  target.protocol = browser.protocol;
  target.host = browser.host;
  return target.toString();
}

export const WORKOS_API_ORIGIN = "https://api.workos.com";

export function workosBrowserOrigin({ dev, env }: AccessInput): string {
  if (dev && isUrl(env.WORKOS_BROWSER_URL)) return new URL(env.WORKOS_BROWSER_URL ?? "").origin;
  return WORKOS_API_ORIGIN;
}

export function safeReturnPath(value: string | null | undefined): string {
  const fallback = "/account";
  if (!value || !value.startsWith("/") || value.startsWith("//") || value.includes("\\")) return fallback;
  try {
    const parsed = new URL(value, "http://site.invalid");
    if (parsed.origin !== "http://site.invalid") return fallback;
    return `${parsed.pathname}${parsed.search}`;
  } catch {
    return fallback;
  }
}
