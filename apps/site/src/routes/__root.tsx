/// <reference types="vite/client" />
import type { ReactNode } from "react";
import { HeadContent, Link, Outlet, Scripts, createRootRoute } from "@tanstack/react-router";
import type { Schemas } from "@flowfokus/api";
import { LogIn, UserRound } from "lucide-react";
import legendFont from "@fontsource/barlow-semi-condensed/600.css?url";
import { getSession, getSitePage } from "../lib/site.functions";
import type { SitePage } from "../server/site";
import appCss from "../styles.css?url";

export const Route = createRootRoute({
  loader: async () => {
    const [page, session] = await Promise.all([getSitePage(), getSession()]);
    return { page, session };
  },
  head: ({ loaderData: data }) => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { name: "theme-color", content: "#eef0f2" },
      { title: data?.page.kind === "gym" ? data.page.organization.name : "Flowfokus public site" },
      ...(data?.page.kind === "gym" ? [] : [{ name: "robots", content: "noindex" }]),
    ],
    links: [
      // WHY: Empty data icon prevents browsers from requesting a missing /favicon.ico.
      { rel: "icon", href: "data:," },
      { rel: "stylesheet", href: legendFont },
      { rel: "stylesheet", href: appCss },
    ],
  }),
  component: RootComponent,
  notFoundComponent: PageNotFound,
});

function RootComponent() {
  const { page, session } = Route.useLoaderData();
  return (
    <RootDocument>
      {page.kind === "gym" ? (
        <GymFrame name={page.organization.name} pages={page.organization.pages} signedIn={session.person !== null}>
          <Outlet />
        </GymFrame>
      ) : (
        <HostMessage page={page} />
      )}
    </RootDocument>
  );
}

function RootDocument({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <head>
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
}

function GymFrame({
  name,
  pages,
  signedIn,
  children,
}: {
  name: string;
  pages: Schemas["PublicPageLink"][];
  signedIn: boolean;
  children: ReactNode;
}) {
  return (
    <div className="site">
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <header className="topbar">
        <div className="wrap">
          <Link to="/" className="gym-mark">
            {name}
          </Link>
          <nav className="topnav" aria-label="Site">
            <Link to="/schedule">Schedule</Link>
            <Link to="/" hash="offers">
              Memberships
            </Link>
            <Link to="/" hash="locations">
              Locations
            </Link>
            {pages.map(({ app, page, title }) => (
              <Link key={`${app}/${page}`} to="/pages/$app/$page" params={{ app, page }}>
                {title}
              </Link>
            ))}
            {signedIn ? (
              <Link to="/account">
                <UserRound aria-hidden="true" />
                Your account
              </Link>
            ) : (
              <Link to="/sign-in">
                <LogIn aria-hidden="true" />
                Member sign-in
              </Link>
            )}
          </nav>
        </div>
      </header>
      <main id="main" tabIndex={-1}>
        {children}
      </main>
    </div>
  );
}

function HostMessage({ page }: { page: Exclude<SitePage, { kind: "gym" }> }) {
  if (page.kind === "setup") {
    const port = page.port ? `:${page.port}` : "";
    const example = `http://chainsaw.localhost${port}/`;
    return (
      <Message title="Open a site by its address">
        <p>
          Put the business's slug in front of <span className="code-line">localhost</span>.
        </p>
        <p>
          For the seeded business, open <a href={example}>{example}</a>.
        </p>
      </Message>
    );
  }
  if (page.kind === "rejected") {
    return (
      <Message title="No site at this address">
        <p>
          {page.reason === "reserved"
            ? "This name is reserved by Flowfokus and cannot be a business."
            : "Sites use an address like chainsaw.flowfokus.com. Check the address and try again."}
        </p>
      </Message>
    );
  }
  if (page.kind === "not_found") {
    return (
      <Message title="No site at this address">
        <p>There is no published business with this name. Check the spelling, or ask the business for its site address.</p>
      </Message>
    );
  }
  return (
    <Message title="Business details cannot load right now">
      <p>The membership service did not answer. Try again in a few minutes.</p>
    </Message>
  );
}

function Message({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="message" id="main">
      <div className="wrap">
        <h1>{title}</h1>
        {children}
      </div>
    </main>
  );
}

function PageNotFound() {
  return (
    <section className="message">
      <div className="wrap">
        <h1>Page not found</h1>
        <p>
          This page does not exist. <Link to="/">Go to the home page</Link>.
        </p>
      </div>
    </section>
  );
}
