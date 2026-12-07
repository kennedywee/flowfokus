export const RESERVED_SLUGS: ReadonlySet<string> = new Set([
  "about",
  "account",
  "admin",
  "api",
  "app",
  "assets",
  "auth",
  "billing",
  "blog",
  "callback",
  "cdn",
  "dashboard",
  "dev",
  "docs",
  "help",
  "flowfokus",
  "localhost",
  "login",
  "logout",
  "mail",
  "member",
  "members",
  "portal",
  "public",
  "root",
  "signin",
  "sign-in",
  "signup",
  "sign-up",
  "staff",
  "staging",
  "static",
  "status",
  "support",
  "test",
  "webhooks",
  "www",
]);

const SLUG = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const LOCAL_BASE = "localhost";

export type HostResolution =
  | { kind: "gym"; slug: string }
  | { kind: "setup" }
  | { kind: "rejected"; reason: "malformed" | "reserved" | "unknown_domain" };

export interface HostOptions {
  baseDomains: readonly string[];
  allowLocalhost: boolean;
}

export function normalizeHost(host: string): string | null {
  const value = host.trim().toLowerCase();
  if (!value || value.length > 260) return null;
  if (value.startsWith("[")) return null;
  const match = /^([^:]+)(?::(\d{1,5}))?$/.exec(value);
  if (!match?.[1]) return null;
  const name = match[1].replace(/\.$/, "");
  if (name.length > 253 || !/^[a-z0-9.-]+$/.test(name)) return null;
  if (name.split(".").some((label) => label.length === 0 || label.length > 63)) return null;
  return name;
}

export function isValidSlug(slug: string): boolean {
  return SLUG.test(slug) && !RESERVED_SLUGS.has(slug);
}

export function resolveSiteHost(host: string | null | undefined, options: HostOptions): HostResolution {
  const name = host ? normalizeHost(host) : null;
  if (!name) return { kind: "rejected", reason: "malformed" };

  const bases = options.allowLocalhost ? [...options.baseDomains, LOCAL_BASE] : [...options.baseDomains];
  for (const base of bases) {
    if (name === base) {
      return base === LOCAL_BASE ? { kind: "setup" } : { kind: "rejected", reason: "unknown_domain" };
    }
    if (!name.endsWith(`.${base}`)) continue;

    const slug = name.slice(0, -(base.length + 1));
    if (!SLUG.test(slug)) return { kind: "rejected", reason: "malformed" };
    if (RESERVED_SLUGS.has(slug)) return { kind: "rejected", reason: "reserved" };
    return { kind: "gym", slug };
  }
  return { kind: "rejected", reason: "unknown_domain" };
}

export function parseBaseDomains(value: string | undefined): string[] {
  const domains = (value ?? "flowfokus.com")
    .split(",")
    .map((domain) => normalizeHost(domain))
    .filter((domain): domain is string => domain !== null);
  return domains.length ? domains : ["flowfokus.com"];
}
