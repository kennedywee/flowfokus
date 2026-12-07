import { env } from "cloudflare:workers";
import { configure } from "@workos/authkit-session";
import { authkitMiddleware, getAuthkit, getAuthKitContextOrNull } from "@workos/authkit-tanstack-react-start";
import { SIGN_OUT_PATH } from "./boundary";
import {
  resolveAuthOrigins,
  resolveProductionAccess,
  resolveStaffAccess,
  safeReturnPath,
  toBrowserUrl,
  toLinkUrl,
  workosBrowserOrigin,
  workosSetting,
  type AuthOrigins,
  type PortalEnv,
  type StaffAccess,
} from "./access";

const dev = import.meta.env.DEV;

function portalEnv(): PortalEnv {
  return env as PortalEnv;
}

export function currentStaffAccess(): StaffAccess {
  // WHY: import.meta.env.DEV is statically replaced at build time so production bundles tree-shake demo and emulator branches out.
  if (import.meta.env.DEV) return resolveStaffAccess({ dev: true, env: portalEnv() });
  return resolveProductionAccess(portalEnv());
}

function authOrigins(request: Request): AuthOrigins {
  return resolveAuthOrigins(request, { dev, env: portalEnv() });
}

export function linkRedirect(response: Response, request: Request): Response {
  const location = response.headers.get("Location");
  if (!location) return response;
  const fixed = toLinkUrl(location, request, { dev, env: portalEnv() });
  if (fixed === location) return response;
  const headers = new Headers(response.headers);
  headers.set("Location", fixed);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

export function formTargets(request: Request): string[] {
  if (currentStaffAccess().kind !== "workos") return [];
  return [workosBrowserOrigin({ dev, env: portalEnv() }, authOrigins(request).browserUrl)];
}

let configured = false;

function configureWorkos() {
  if (configured) return;
  configure((name: string) => workosSetting(name, { dev, env: portalEnv() }));
  configured = true;
}

const sdkMiddleware = authkitMiddleware();
type SdkServer = (args: unknown) => Promise<unknown>;

// WHY: Sign-out skips AuthKit refresh middleware because a refresh would re-write the cookie right after sign-out clears it.
export function runWorkosMiddleware<T extends { request: Request; next: () => unknown }>(args: T): ReturnType<T["next"]> {
  if (currentStaffAccess().kind !== "workos" || new URL(args.request.url).pathname === SIGN_OUT_PATH) {
    return args.next() as ReturnType<T["next"]>;
  }
  configureWorkos();
  return (sdkMiddleware.options.server as unknown as SdkServer)(args) as ReturnType<T["next"]>;
}

export interface StaffUser {
  name: string;
  email: string;
}

interface SessionTokens {
  accessToken: string;
  refreshToken: string;
  organizationId: string | null;
  user: Parameters<Awaited<ReturnType<typeof getAuthkit>>["refreshSession"]>[0]["user"];
  impersonator: Parameters<Awaited<ReturnType<typeof getAuthkit>>["refreshSession"]>[0]["impersonator"];
}

const requestSessions = new WeakMap<Request, { tokens: SessionTokens | null; switching: Map<string, Promise<boolean>> }>();

function requestSession() {
  const context = getAuthKitContextOrNull();
  if (!context) return null;
  let state = requestSessions.get(context.request);
  if (!state) {
    const auth = context.auth();
    const tokens: SessionTokens | null =
      auth.user && auth.accessToken && "refreshToken" in auth && auth.refreshToken
        ? {
            accessToken: auth.accessToken,
            refreshToken: auth.refreshToken,
            organizationId: auth.organizationId ?? null,
            user: auth.user,
            impersonator: auth.impersonator,
          }
        : null;
    state = { tokens, switching: new Map() };
    requestSessions.set(context.request, state);
  }
  return state;
}

export function signedInUser(): StaffUser | null {
  const tokens = requestSession()?.tokens;
  if (!tokens) return null;
  const { firstName, lastName, email } = tokens.user;
  const name = [firstName, lastName].filter(Boolean).join(" ") || email;
  return { name, email };
}

export function currentAccessToken(): string | null {
  return requestSession()?.tokens?.accessToken ?? null;
}

export function refreshFor(organizationId: string): Promise<boolean> {
  const state = requestSession();
  if (!state?.tokens) return Promise.resolve(false);
  const pending = state.switching.get(organizationId);
  if (pending) return pending;

  const tokens = state.tokens;
  const run = (async () => {
    try {
      const authkit = await getAuthkit();
      const { auth, encryptedSession } = await authkit.refreshSession(
        { accessToken: tokens.accessToken, refreshToken: tokens.refreshToken, user: tokens.user, impersonator: tokens.impersonator },
        organizationId,
      );
      if (!auth.user || !auth.accessToken || auth.organizationId !== organizationId) return false;
      await authkit.saveSession(undefined, encryptedSession);
      state.tokens = {
        accessToken: auth.accessToken,
        refreshToken: auth.refreshToken ?? tokens.refreshToken,
        organizationId: auth.organizationId ?? null,
        user: auth.user,
        impersonator: auth.impersonator,
      };
      return true;
    } catch {
      return false;
    }
  })();
  state.switching.set(organizationId, run);
  return run;
}

export function currentOrganizationId(): string | null {
  return requestSession()?.tokens?.organizationId ?? null;
}

export async function signInUrl(request: Request, returnTo: string | null): Promise<string | null> {
  const origins = authOrigins(request);
  if (!origins.allowed) return null;
  configureWorkos();
  const authkit = await getAuthkit();
  const { url } = await authkit.createSignIn(undefined, {
    returnPathname: safeReturnPath(returnTo),
    redirectUri: origins.redirectUri,
  });
  return toBrowserUrl(url, { dev, env: portalEnv() }, origins.browserUrl);
}

function sessionIdFrom(accessToken: string): string | null {
  try {
    const payload = accessToken.split(".")[1] ?? "";
    const json = atob(payload.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(payload.length / 4) * 4, "="));
    const sid = (JSON.parse(json) as { sid?: unknown }).sid;
    return typeof sid === "string" ? sid : null;
  } catch {
    return null;
  }
}

export async function signOut(request: Request): Promise<{ location: string; cookies: string[] }> {
  configureWorkos();
  const origins = authOrigins(request);
  const returnTo = origins.home;
  const authkit = await getAuthkit();
  let sessionId: string | null = null;
  try {
    const session = await authkit.getSession(request);
    sessionId = session ? sessionIdFrom(session.accessToken) : null;
  } catch {
    sessionId = null;
  }

  if (!sessionId) {
    const cleared = await authkit.clearSession(new Response());
    return { location: returnTo, cookies: cleared.response?.headers.getSetCookie() ?? headerList(cleared.headers) };
  }

  const { logoutUrl, response, headers } = await authkit.signOut(sessionId, { returnTo });
  return {
    location: toBrowserUrl(logoutUrl, { dev, env: portalEnv() }, origins.browserUrl),
    cookies: response?.headers.getSetCookie() ?? headerList(headers),
  };
}

function headerList(headers: Record<string, string | string[]> | undefined): string[] {
  const value = headers?.["Set-Cookie"];
  if (!value) return [];
  return Array.isArray(value) ? value : [value];
}
