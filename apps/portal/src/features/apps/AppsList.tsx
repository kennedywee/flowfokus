import type { ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import type { Schemas } from "@flowfokus/api";
import { RecordBackdrop } from "@/components/parts/Backdrop";
import {
  CellStack,
  ListTable,
  ListTableBody,
  ListTableCell,
  ListTableEmpty,
  ListTableLoading,
  ListTableRow,
  type ListColumn,
} from "@/components/parts/ListTable";
import { Dot, Tile, type DotTone } from "@/components/parts/marks";
import { buttonVariants } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { useCan, useOrganization } from "../../lib/organization";
import type { Result } from "../../lib/result";
import { DidNotLoad } from "./AppStates";
import { APP_ICON, appState, openFirst } from "./facts";

const icon = { "aria-hidden": true, focusable: false } as const;

const COLUMNS: ListColumn[] = [
  { id: "name", label: "App" },
  { id: "status", label: "Status", width: "160px" },
];

function stateTone({ archived_at, live_version }: Schemas["AppSummary"]): DotTone {
  if (archived_at) return "neutral";
  return live_version === null ? "warning" : "good";
}

export function AppsList({ apps }: { apps: Result<Schemas["AppSummary"][]> }) {
  const can = useCan();
  const { slug } = useOrganization();
  if (!can("settings:manage")) {
    return (
      <Frame>
        <ListTable label="Apps" columns={COLUMNS}>
          <ListTableEmpty title="Your role cannot change apps." />
        </ListTable>
      </Frame>
    );
  }
  if (!apps.ok) {
    return (
      <Frame>
        <DidNotLoad error={apps.error} title="Apps did not load" />
      </Frame>
    );
  }
  return (
    <Frame action={<NewAppLink />}>
      <ListTable label="Apps" columns={COLUMNS}>
        {apps.data.length ? (
          <ListTableBody>
            {openFirst(apps.data).map((app) => (
              <ListTableRow key={app.id}>
                <ListTableCell>
                  <Link to="/$org/apps/$appId" params={{ org: slug, appId: app.id }} className="list-table__link">
                    <CellStack
                      lead={
                        <Tile square>
                          <Icon name={APP_ICON[app.icon]} size={16} {...icon} />
                        </Tile>
                      }
                      title={app.name}
                    />
                  </Link>
                </ListTableCell>
                <ListTableCell>
                  <span className="products-status">
                    <Dot tone={stateTone(app)} />
                    {appState(app)}
                  </span>
                </ListTableCell>
              </ListTableRow>
            ))}
          </ListTableBody>
        ) : (
          <ListTableEmpty title="No apps yet" action={<NewAppLink secondary />} />
        )}
      </ListTable>
    </Frame>
  );
}

export function AppsLoading() {
  return (
    <Frame>
      <ListTable label="Apps" columns={COLUMNS}>
        <ListTableLoading rows={4} label="Loading apps" />
      </ListTable>
    </Frame>
  );
}

function Frame({ action, children }: { action?: ReactNode; children: ReactNode }) {
  return (
    <div className="page app-page">
      <RecordBackdrop record="app" />
      <header className="app-page__head">
        <h1>Apps</h1>
        {action ? <div className="page-actions page-actions--phone">{action}</div> : null}
      </header>
      {children}
    </div>
  );
}

function NewAppLink({ secondary = false }: { secondary?: boolean }) {
  const { slug } = useOrganization();
  return (
    <Link to="/$org/apps/new" params={{ org: slug }} className={buttonVariants({ variant: secondary ? "secondary" : "default", size: "compact" })}>
      New app
    </Link>
  );
}
