/// <reference types="vite/client" />
import type { ReactNode } from "react";
import { HeadContent, Link, Outlet, Scripts, createRootRoute, useRouterState, type ErrorComponentProps } from "@tanstack/react-router";
import sansFont from "@fontsource-variable/geist/index.css?url";
import monoFont from "@fontsource-variable/geist-mono/index.css?url";
// WHY: Preload the Latin Geist files the stylesheets use, so text does not swap fonts after first paint.
import geistFontUrl from "@fontsource-variable/geist/files/geist-latin-wght-normal.woff2?url";
import geistMonoFontUrl from "@fontsource-variable/geist-mono/files/geist-mono-latin-wght-normal.woff2?url";
// WHY: Emit font files as external assets instead of inlining so browsers cache them.
import faviconSvg from "../assets/flowfokus-mark.svg?url&no-inline";
import faviconPng from "../assets/favicon-32.png?url&no-inline";
import appleTouchIcon from "../assets/apple-touch-icon.png?url&no-inline";
import { ToastProvider } from "../components/Toast";
import { Blocked } from "../components/Blocked";
import { getTheme } from "../lib/theme.functions";
import type { Theme } from "../lib/validate";
import appCss from "../styles.css?url";
import { buttonVariants } from "@/components/ui/button";

const PAGE_COLOUR = { light: "#ffffff", dark: "#09090b" } as const;

function themeMeta(theme: Theme) {
  if (theme !== "system") {
    return [
      { name: "color-scheme", content: theme },
      { name: "theme-color", content: PAGE_COLOUR[theme] },
    ];
  }
  // WHY: TanStack Router keeps one meta tag per name, so omit theme-color rather than hardcoding one theme.
  return [{ name: "color-scheme", content: "light dark" }];
}

export const Route = createRootRoute({
  loader: () => getTheme(),
  staleTime: Infinity,
  head: ({ loaderData }) => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { name: "robots", content: "noindex, nofollow" },
      ...themeMeta(loaderData ?? "system"),
      { title: "Flowfokus staff portal" },
    ],
    links: [
      { rel: "icon", type: "image/svg+xml", href: faviconSvg },
      { rel: "icon", type: "image/png", sizes: "32x32", href: faviconPng },
      { rel: "apple-touch-icon", href: appleTouchIcon },
      { rel: "preload", href: geistFontUrl, as: "font", type: "font/woff2", crossOrigin: "anonymous" },
      { rel: "preload", href: geistMonoFontUrl, as: "font", type: "font/woff2", crossOrigin: "anonymous" },
      { rel: "stylesheet", href: sansFont },
      { rel: "stylesheet", href: monoFont },
      { rel: "stylesheet", href: appCss },
    ],
  }),
  component: RootComponent,
  notFoundComponent: NotFound,
  errorComponent: AppError,
});

function RootComponent() {
  return (
    <RootDocument>
      <Outlet />
    </RootDocument>
  );
}

function RootDocument({ children }: { children: ReactNode }) {
  // WHY: Read theme from router state so the error boundary still renders when the root loader fails.
  const theme = useRouterState({ select: (state) => state.matches[0]?.loaderData as Theme | undefined });
  return (
    <html lang="en" className={theme === "light" ? "light" : theme === "dark" ? "dark" : undefined}>
      <head>
        <HeadContent />
      </head>
      <body>
        <ToastProvider>{children}</ToastProvider>
        <Scripts />
      </body>
    </html>
  );
}

function NotFound() {
  return (
    <Blocked title="Page not found" message="This address does not match a portal page. Check the address, or go to the staff portal.">
      <Link to="/" className={`${buttonVariants()} entry__action`}>
        Go to the staff portal
      </Link>
    </Blocked>
  );
}

function AppError({ error }: ErrorComponentProps) {
  if (import.meta.env.DEV) console.error(error);
  return (
    <RootDocument>
      <Blocked title="Something went wrong" message="The page could not open. Reload to try again.">
        <button type="button" className={`${buttonVariants()} entry__action`} onClick={() => window.location.reload()}>
          Reload
        </button>
      </Blocked>
    </RootDocument>
  );
}
