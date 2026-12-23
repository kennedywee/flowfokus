import { Link, createFileRoute, notFound } from "@tanstack/react-router";
import type { Schemas } from "@flowfokus/api";
import { LogIn } from "lucide-react";
import { formatValue } from "../../lib/format";
import { useDates, useSession } from "../../lib/site";
import { getAppPage } from "../../lib/site.functions";
import type { OwnEntries } from "../../server/site";

export const Route = createFileRoute("/pages/$app/$page")({
  loader: async ({ params }) => {
    const result = await getAppPage({ data: params });
    if (result.kind === "not_found") throw notFound();
    return result;
  },
  component: AppPage,
});

function AppPage() {
  const result = Route.useLoaderData();
  if (result.kind === "error") {
    return (
      <section className="message">
        <div className="wrap">
          <h1>This page did not load</h1>
          <p>Try again in a minute.</p>
        </div>
      </section>
    );
  }
  const { page, own } = result;
  return (
    <section className="app-page" aria-labelledby="page-heading">
      <div className="wrap">
        <h1 id="page-heading">{page.title}</h1>
        <Own own={own} />
        {page.table.rows.length ? (
          <Entries table={page.table} labelledBy="page-heading" />
        ) : (
          <div className="empty">
            <p className="empty__title">Nothing listed yet</p>
          </div>
        )}
      </div>
    </section>
  );
}

function Own({ own }: { own: OwnEntries }) {
  const { app, page } = Route.useParams();
  const { signInOn } = useSession();
  if (own.kind === "none" || (own.kind === "signed_out" && !signInOn)) return null;
  if (own.kind === "signed_out") {
    return (
      <div className="actions">
        <a className="button button--quiet" href={`/auth/start?returnTo=/pages/${app}/${page}`}>
          <LogIn aria-hidden="true" />
          Sign in to see yours
        </a>
      </div>
    );
  }
  if (own.kind === "joining") {
    return (
      <div className="actions">
        <Link to="/account" className="button button--quiet">
          Open your account to see yours
        </Link>
      </div>
    );
  }
  return (
    <section className="app-page__own" aria-labelledby="own-heading">
      <h2 id="own-heading">Yours</h2>
      {own.kind === "error" ? (
        <div className="notice" data-tone="error" role="alert">
          <span className="lamp" data-state="denied" aria-hidden="true" />
          <p className="notice__title">Yours did not load</p>
          <p className="notice__body">Reload the page to try again.</p>
        </div>
      ) : own.table.rows.length ? (
        <Entries table={own.table} labelledBy="own-heading" />
      ) : (
        <p className="empty">You have none right now.</p>
      )}
    </section>
  );
}

function Entries({ table: { columns, rows }, labelledBy }: { table: Schemas["PageTable"]; labelledBy: string }) {
  const { calendarDate } = useDates();
  return (
    <div className="plate entries" role="region" aria-labelledby={labelledBy} tabIndex={0}>
      <table aria-labelledby={labelledBy}>
        <thead>
          <tr>
            {columns.map(({ id, label }) => (
              <th key={id} scope="col">
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={index}>
              {columns.map(({ id, kind }) => (
                <td key={id}>{formatValue(row[id], kind, calendarDate)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
