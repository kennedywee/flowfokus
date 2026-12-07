export const DEFAULT_LOCAL_API_BASE_URL = "http://127.0.0.1:4000";
const MIN_DEMO_TOKEN_LENGTH = 16;
const MIN_COOKIE_PASSWORD_LENGTH = 32;

// WHY: Browsers accept __Host- cookies only with Secure, so plain-HTTP dev uses the bare cookie name.
export const SESSION_COOKIE = "__Host-hf_session";
export const LOCAL_SESSION_COOKIE = "hf_session";

export interface PortalEnv {
  API_BASE_URL?: string;
  FLOWFOKUS_DEMO_MODE?: string;
  FLOWFOKUS_DEMO_TOKEN?: string;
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
  FLOWFOKUS_DEV_AUTH_HOSTS?: string;
}

export type UnavailableReason =
  | "sign_in_not_configured"
  | "sign_in_misconfigured"
  | "sign_in_not_verified"
  | "demo_token_invalid";

export type StaffAccess =
  | { kind: "demo"; token: string }
  | { kind: "workos" }
  | { kind: "unavailable"; reason: UnavailableReason };

export type PublicAccess =
  | { kind: "demo" }
  | { kind: "workos" }
  | { kind: "unavailable"; reason: UnavailableReason };

export interface AccessInput {
  dev: boolean;
  env: PortalEnv;
}

function workosConfigured(env: PortalEnv): boolean {
  return Boolean(env.WORKOS_CLIENT_ID && env.WORKOS_COOKIE_PASSWORD && env.WORKOS_REDIRECT_URI);
}

function isHttpsUrl(value: string | undefined): boolean {
  try {
    return new URL(value ?? "").protocol === "https:";
  } catch {
    return false;
  }
}

function isUrl(value: string | undefined): boolean {
  try {
    new URL(value ?? "");
    return true;
  } catch {
    return false;
  }
}

export function resolveStaffAccess({ dev, env }: AccessInput): StaffAccess {
  // WHY: Demo opt-in overrides local WorkOS env vars in dev so developers can switch modes without editing .env.
  if (dev && env.FLOWFOKUS_DEMO_MODE === "true") {
    const token = env.FLOWFOKUS_DEMO_TOKEN ?? "";
    if (token.length < MIN_DEMO_TOKEN_LENGTH) {
      return { kind: "unavailable", reason: "demo_token_invalid" };
    }
    return { kind: "demo", token };
  }

  if (dev) {
    if (!workosConfigured(env)) return { kind: "unavailable", reason: "sign_in_not_configured" };
    if ((env.WORKOS_COOKIE_PASSWORD ?? "").length < MIN_COOKIE_PASSWORD_LENGTH || !isUrl(env.WORKOS_REDIRECT_URI)) {
      return { kind: "unavailable", reason: "sign_in_misconfigured" };
    }
    return { kind: "workos" };
  }

  return resolveProductionAccess(env);
}

export function resolveProductionAccess(env: PortalEnv): StaffAccess {
  if (!workosConfigured(env)) return { kind: "unavailable", reason: "sign_in_not_configured" };
  if (
    !env.WORKOS_API_KEY ||
    (env.WORKOS_COOKIE_PASSWORD ?? "").length < MIN_COOKIE_PASSWORD_LENGTH ||
    !isHttpsUrl(env.WORKOS_REDIRECT_URI)
  ) {
    return { kind: "unavailable", reason: "sign_in_misconfigured" };
  }
  if (env.WORKOS_VERIFIED !== "true") return { kind: "unavailable", reason: "sign_in_not_verified" };
  return { kind: "workos" };
}

export function toPublicAccess(access: StaffAccess): PublicAccess {
  return access.kind === "unavailable" ? { kind: "unavailable", reason: access.reason } : { kind: access.kind };
}

export function workosSetting(name: string, { dev, env }: AccessInput): string | undefined {
  switch (name) {
    case "WORKOS_CLIENT_ID":
    case "WORKOS_API_KEY":
    case "WORKOS_REDIRECT_URI":
    case "WORKOS_COOKIE_PASSWORD":
      return env[name] || undefined;
    case "WORKOS_COOKIE_NAME":
      return isHttpsUrl(env.WORKOS_REDIRECT_URI) ? SESSION_COOKIE : LOCAL_SESSION_COOKIE;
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

export function toBrowserUrl(url: string, { dev, env }: AccessInput, browserUrl = env.WORKOS_BROWSER_URL): string {
  if (!dev || !browserUrl || !env.WORKOS_API_HOSTNAME) return url;
  const scheme = env.WORKOS_API_HTTPS === "false" ? "http:" : "https:";
  const internal = new URL(`${scheme}//${env.WORKOS_API_HOSTNAME}${env.WORKOS_API_PORT ? `:${env.WORKOS_API_PORT}` : ""}`);
  const target = new URL(url);
  if (target.origin !== internal.origin) return url;
  const browser = new URL(browserUrl);
  target.protocol = browser.protocol;
  target.host = browser.host;
  // WHY: Assigning .host preserves the port when WORKOS_BROWSER_URL omits one.
  target.port = browser.port;
  return target.toString();
}

export const WORKOS_API_ORIGIN = "https://api.workos.com";

export function workosBrowserOrigin({ dev, env }: AccessInput, browserUrl = env.WORKOS_BROWSER_URL): string {
  if (!dev) return WORKOS_API_ORIGIN;
  const candidates = [
    browserUrl,
    env.WORKOS_API_HOSTNAME
      ? `${env.WORKOS_API_HTTPS === "false" ? "http" : "https"}://${env.WORKOS_API_HOSTNAME}${env.WORKOS_API_PORT ? `:${env.WORKOS_API_PORT}` : ""}`
      : undefined,
  ];
  for (const candidate of candidates) {
    if (candidate && isUrl(candidate)) return new URL(candidate).origin;
  }
  return WORKOS_API_ORIGIN;
}

export const DEFAULT_DEV_AUTH_HOSTS = "localhost,127.0.0.1,::1";

export function isPrivateDevHost(hostname: string): boolean {
  if (hostname === "localhost" || hostname.endsWith(".localhost") || hostname.endsWith(".ts.net")) return true;
  if (hostname === "[::1]") return true;
  if (/^\[f[cd][0-9a-f]{2}:/.test(hostname)) return true;
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(hostname);
  if (!ipv4) return false;
  const [a = 0, b = 0] = ipv4.slice(1, 3).map(Number);
  return a === 127 || a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
}

function devAuthHostname(entry: string): string | null {
  const host = entry.trim().toLowerCase();
  if (!host) return null;
  const bracketed = host.includes(":") && !host.startsWith("[") ? `[${host}]` : host;
  try {
    const url = new URL(`http://${bracketed}`);
    // WHY: Entries must be bare hostnames without ports, paths, or credentials.
    if (url.host !== url.hostname || url.pathname !== "/" || url.username || url.search || url.hash) return null;
    return url.hostname;
  } catch {
    return null;
  }
}

export function devAuthHosts(env: PortalEnv): Set<string> {
  const hosts = new Set<string>();
  for (const entry of (env.FLOWFOKUS_DEV_AUTH_HOSTS ?? DEFAULT_DEV_AUTH_HOSTS).split(",")) {
    const hostname = devAuthHostname(entry);
    if (hostname && isPrivateDevHost(hostname)) hosts.add(hostname);
  }
  return hosts;
}

const DEV_LINK_DOMAIN = "on.boat.dev";

export interface DevLinkHost {
  sandbox: string;
  port: string;
}

export function devLinkHost(hostname: string): DevLinkHost | null {
  if (!hostname.endsWith(`.${DEV_LINK_DOMAIN}`)) return null;
  const link = /^([a-z0-9]+(?:-[a-z0-9]+)*)-(\d{1,5})$/.exec(hostname.slice(0, -DEV_LINK_DOMAIN.length - 1));
  return link ? { sandbox: link[1]!, port: link[2]! } : null;
}

export interface AuthOrigins {
  allowed: boolean;
  redirectUri: string;
  home: string;
  browserUrl: string | undefined;
}

export function resolveAuthOrigins(request: Request, { dev, env }: AccessInput): AuthOrigins {
  const configured = new URL(env.WORKOS_REDIRECT_URI ?? "");
  const fallback: AuthOrigins = {
    allowed: !dev,
    redirectUri: configured.toString(),
    home: new URL("/", configured).toString(),
    browserUrl: dev ? env.WORKOS_BROWSER_URL : undefined,
  };
  if (!dev) return fallback;

  const current = new URL(request.url);
  const link = devLinkHost(current.hostname);
  if (link) {
    if (current.port !== "" || link.port !== configured.port) return fallback;
    const origin = (port: string) => `https://${link.sandbox}-${port}.${DEV_LINK_DOMAIN}`;
    const browserPort = isUrl(env.WORKOS_BROWSER_URL) ? new URL(env.WORKOS_BROWSER_URL ?? "").port : "";
    return {
      allowed: true,
      redirectUri: `${origin(link.port)}${configured.pathname}`,
      home: `${origin(link.port)}/`,
      browserUrl: browserPort ? origin(browserPort) : env.WORKOS_BROWSER_URL,
    };
  }
  if (current.protocol !== configured.protocol || current.port !== configured.port) return fallback;
  if (current.hostname !== configured.hostname && !devAuthHosts(env).has(current.hostname)) return fallback;

  const redirect = new URL(configured);
  redirect.hostname = current.hostname;
  let browserUrl = env.WORKOS_BROWSER_URL;
  if (browserUrl && isUrl(browserUrl)) {
    const browser = new URL(browserUrl);
    browser.hostname = current.hostname;
    browserUrl = browser.origin;
  }
  return { allowed: true, redirectUri: redirect.toString(), home: new URL("/", redirect).toString(), browserUrl };
}

export function toLinkUrl(location: string, request: Request, { dev }: AccessInput): string {
  if (!dev) return location;
  const current = new URL(request.url);
  if (!devLinkHost(current.hostname)) return location;
  try {
    const target = new URL(location);
    if (target.protocol !== "http:" || target.host !== current.host) return location;
    target.protocol = "https:";
    return target.toString();
  } catch {
    return location;
  }
}

export function safeReturnPath(value: string | null | undefined): string {
  if (!value || !value.startsWith("/") || value.startsWith("//") || value.includes("\\")) return "/";
  try {
    const parsed = new URL(value, "http://portal.invalid");
    if (parsed.origin !== "http://portal.invalid") return "/";
    return `${parsed.pathname}${parsed.search}`;
  } catch {
    return "/";
  }
}

export function resolveApiBaseUrl(dev: boolean, env: PortalEnv): string | undefined {
  const configured = env.API_BASE_URL?.trim();
  if (configured) return configured;
  return dev ? DEFAULT_LOCAL_API_BASE_URL : undefined;
}
