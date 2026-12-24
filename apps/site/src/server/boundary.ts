import type { CsrfMiddlewareOptions } from "@tanstack/react-start";

export type HandlerType = "serverFn" | "router";

export const SIGN_OUT_PATH = "/sign-out";

export const csrfOptions = {
  filter: ({ handlerType, pathname }: { handlerType: HandlerType; pathname: string }) =>
    handlerType === "serverFn" || pathname === SIGN_OUT_PATH,
} satisfies CsrfMiddlewareOptions;

export function rejectUnsafeRequest(request: Request, handlerType: HandlerType, dev = false): Response | null {
  const method = request.method.toUpperCase();

  if (handlerType === "router") {
    if (new URL(request.url).pathname === SIGN_OUT_PATH) {
      return method === "POST" ? null : plainResponse(405, "Method not allowed", { Allow: "POST" });
    }
    if (method === "GET" || method === "HEAD") return null;
    return plainResponse(405, "Method not allowed", { Allow: "GET, HEAD" });
  }

  if (!isAllowedServerFn(new URL(request.url).pathname, dev)) return plainResponse(404, "Not found");
  if (method === "GET") return null;
  if (method !== "POST") return plainResponse(405, "Method not allowed", { Allow: "GET, POST" });

  const contentType = request.headers.get("content-type") ?? "";
  const mediaType = contentType.split(";")[0]?.trim().toLowerCase();
  if (mediaType !== "application/json") return plainResponse(415, "Writes accept JSON only");
  return null;
}

export const SERVER_FN_BASE = "/_serverFn/";

const DEV_SERVER_FN_FILE = /^\/src\/lib\/[a-z][a-z-]*\.functions\.ts\?tss-serverfn-split$/;
const DEV_SERVER_FN_EXPORT = /^[A-Za-z][A-Za-z0-9]*_createServerFn_handler$/;
const SERVER_FN_ID = /^[A-Za-z0-9_-]+$/;

// WHY: In dev Start accepts raw file paths under /_serverFn/; require canonical base64url JSON naming site *.functions.ts to block WorkOS token server functions.
export function isAllowedServerFn(pathname: string, dev: boolean): boolean {
  if (!pathname.startsWith(SERVER_FN_BASE)) return false;
  const id = pathname.slice(SERVER_FN_BASE.length).split("/")[0] ?? "";
  if (!SERVER_FN_ID.test(id)) return false;
  if (!dev) return true;
  try {
    const base64 = id.replace(/-/g, "+").replace(/_/g, "/");
    const text = atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, "="));
    // WHY: Reject non-canonical base64url IDs so lenient decoders cannot smuggle another path.
    const canonical = btoa(text).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    if (canonical !== id) return false;
    const decoded = JSON.parse(new TextDecoder().decode(Uint8Array.from(text, (c) => c.charCodeAt(0)))) as Record<string, unknown>;
    const keys = Object.keys(decoded).sort().join(",");
    return (
      keys === "export,file" &&
      typeof decoded.file === "string" &&
      typeof decoded.export === "string" &&
      DEV_SERVER_FN_FILE.test(decoded.file) &&
      DEV_SERVER_FN_EXPORT.test(decoded.export)
    );
  } catch {
    return false;
  }
}

export function createNonce(): string {
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  let text = "";
  for (const byte of bytes) text += String.fromCharCode(byte);
  return btoa(text);
}

export function contentSecurityPolicy(nonce: string, dev: boolean, formTargets: readonly string[] = []): string {
  const script = dev ? "'self' 'unsafe-inline' 'unsafe-eval'" : `'self' 'nonce-${nonce}'`;
  const connect = dev ? "'self' ws: wss:" : "'self'";
  return [
    "default-src 'self'",
    `script-src ${script}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self'",
    `connect-src ${connect}`,
    // WHY: A frame can send data away by opening another address, and this keeps the frame of the views on its own page.
    "frame-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    ["form-action 'self'", ...formTargets].join(" "),
    "frame-ancestors 'none'",
  ].join("; ");
}

export function securityHeaders(nonce: string, dev: boolean, formTargets: readonly string[] = []): Record<string, string> {
  return {
    "Content-Security-Policy": contentSecurityPolicy(nonce, dev, formTargets),
    "Cache-Control": "private, no-store",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Cross-Origin-Opener-Policy": "same-origin",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=()",
  };
}

export function withHeaders(response: Response, headers: Record<string, string>): Response {
  const next = new Response(response.body, response);
  for (const [name, value] of Object.entries(headers)) next.headers.set(name, value);
  return next;
}

function plainResponse(status: number, message: string, headers: Record<string, string> = {}): Response {
  return new Response(message, {
    status,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "private, no-store", ...headers },
  });
}
