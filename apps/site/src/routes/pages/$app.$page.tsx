import { type ReactNode, useState } from "react";
import { Link, createFileRoute, notFound, useRouter } from "@tanstack/react-router";
import type { Schemas } from "@flowfokus/api";
import { LogIn } from "lucide-react";
import { EntryAction } from "../../components/EntryAction";
import { formatValue } from "../../lib/format";
import { useDates, useSession } from "../../lib/site";
import { getAppPage, submitPageAction, submitPageRequest } from "../../lib/site.functions";
import type { OwnEntries } from "../../server/site";
import { PageView } from "../../views/PageView";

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
  const name = Route.useParams();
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
  const tables = <Tables page={page} own={own} />;
  return (
    <section className="app-page" aria-labelledby="page-heading">
      <div className="wrap">
        <h1 id="page-heading">{page.title}</h1>
        {page.view ? <PageView page={page} own={own} name={name} notice={<OwnProblem own={own} />} fallback={tables} /> : tables}
      </div>
    </section>
  );
}

function Tables({ page, own }: { page: Schemas["PublicPage"]; own: OwnEntries }) {
  return (
    <>
      <Own own={own} />
      {page.table.columns.length === 0 ? null : page.table.rows.length ? (
        <Entries table={page.table} labelledBy="page-heading" />
      ) : (
        <div className="empty">
          <p className="empty__title">Nothing listed yet</p>
        </div>
      )}
    </>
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
  if (own.kind === "joining") return <OwnProblem own={own} />;
  return (
    <section className="app-page__own" aria-labelledby="own-heading">
      <h2 id="own-heading">Yours</h2>
      {own.kind === "error" ? (
        <OwnProblem own={own} />
      ) : (
        <>
          {own.table.request ? <Request request={own.table.request} /> : null}
          {own.table.rows.length ? <OwnTable table={own.table} /> : <p className="empty">You have none right now.</p>}
        </>
      )}
    </section>
  );
}

function OwnProblem({ own }: { own: OwnEntries }) {
  if (own.kind === "joining") {
    return (
      <div className="actions">
        <Link to="/account" className="button button--quiet">
          Open your account to see yours
        </Link>
      </div>
    );
  }
  if (own.kind !== "error") return null;
  return (
    <div className="notice" data-tone="error" role="alert">
      <span className="lamp" data-state="denied" aria-hidden="true" />
      <p className="notice__title">Yours did not load</p>
      <p className="notice__body">Reload the page to try again.</p>
    </div>
  );
}

function Request({ request }: { request: NonNullable<Schemas["MemberPage"]["request"]> }) {
  const page = Route.useParams();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  return (
    <div className="actions">
      <button type="button" className="button" onClick={() => setOpen(true)}>
        {request.label}
      </button>
      {open ? (
        <EntryAction
          title={request.label}
          action={{ label: "Send", asks: request.asks }}
          onClose={() => setOpen(false)}
          onRun={async (values) => {
            const result = await submitPageRequest({ data: { ...page, values } });
            if (result.ok) await router.invalidate({ sync: true });
            return result;
          }}
        />
      ) : null}
    </div>
  );
}

function OwnTable({ table }: { table: Schemas["MemberPage"] }) {
  const page = Route.useParams();
  const router = useRouter();
  const [chosen, setChosen] = useState<{ entryId: string; name: string; action: Schemas["MemberAction"] } | null>(null);
  const nameOf = (index: number) => {
    const naming = table.columns.find(({ kind }) => kind === "text");
    const value = naming && table.rows[index]?.[naming.id];
    return typeof value === "string" ? value : "";
  };
  const buttons = (index: number) => {
    const entry = table.entries[index];
    return table.actions
      .filter(({ id }) => entry?.available_actions.includes(id))
      .map((action) => (
        <button
          key={action.id}
          type="button"
          className="button button--quiet"
          aria-label={`${action.label} ${nameOf(index)}`.trim()}
          onClick={() => entry && setChosen({ entryId: entry.id, name: nameOf(index), action })}
        >
          {action.label}
        </button>
      ));
  };
  return (
    <>
      <Entries table={table} labelledBy="own-heading" buttons={table.actions.length ? buttons : undefined} />
      {chosen ? (
        <EntryAction
          title={`${chosen.action.label} ${chosen.name}`.trim()}
          action={chosen.action}
          onClose={() => setChosen(null)}
          onRun={async (values) => {
            const result = await submitPageAction({ data: { ...page, entryId: chosen.entryId, actionId: chosen.action.id, values } });
            if (result.ok) await router.invalidate({ sync: true });
            return result;
          }}
        />
      ) : null}
    </>
  );
}

function Entries({
  table: { columns, rows },
  labelledBy,
  buttons,
}: {
  table: Schemas["PageTable"];
  labelledBy: string;
  buttons?: ((index: number) => ReactNode) | undefined;
}) {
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
            {buttons ? (
              <th scope="col">
                <span className="visually-hidden">Actions</span>
              </th>
            ) : null}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={index}>
              {columns.map(({ id, kind }) => (
                <td key={id}>{formatValue(row[id], kind, calendarDate)}</td>
              ))}
              {buttons ? (
                <td>
                  <div className="actions">{buttons(index)}</div>
                </td>
              ) : null}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
