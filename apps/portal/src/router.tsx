import type { ActionsReserve, TopbarLink } from "./lib/topbar-actions";
import { createRouter } from "@tanstack/react-router";
import { createIsomorphicFn, getGlobalStartContext } from "@tanstack/react-start";
import { routeTree } from "./routeTree.gen";

const getNonce = createIsomorphicFn()
  .server(() => (getGlobalStartContext() as { nonce?: string } | undefined)?.nonce)
  .client(() => undefined);

export function getRouter() {
  const nonce = getNonce();
  return createRouter({
    routeTree,
    scrollRestoration: true,
    // WHY: Scroll restoration targets the inner main column rather than the document body.
    scrollToTopSelectors: ['[data-scroll-restoration-id="main"]'],
    defaultPreload: "intent",
    // WHY: Always reload on navigation so staff views reflect fresh API data.
    defaultPreloadStaleTime: 0,
    ...(nonce ? { ssr: { nonce } } : {}),
  });
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof getRouter>;
  }
  interface StaticDataRouteOption {
    actionsReserve?: ActionsReserve;
    topbarLink?: TopbarLink;
    crumb?: (loaderData: unknown) => string | undefined;
    section?: "/$org/programs" | "/$org/apps";
    trail?: (loaderData: unknown, timeZone: string) => { label: string; program?: string }[];
  }
}
