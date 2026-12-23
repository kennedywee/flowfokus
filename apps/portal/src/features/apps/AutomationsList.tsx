import type { ReactNode } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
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
import { Dot, Tile } from "@/components/parts/marks";
import { buttonVariants } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Icon } from "@/components/ui/icon";
import { PageActions } from "../../components/PageActions";
import { useCan, useOrganization } from "../../lib/organization";
import type { Result } from "../../lib/result";
import { AppRuns } from "./AppRuns";
import { DidNotLoad } from "./AppStates";
import type { LoadedAutomations } from "./automationList";
import { APP_ICON } from "./facts";

const icon = { "aria-hidden": true, focusable: false } as const;

const COLUMNS: ListColumn[] = [
  { id: "name", label: "Automation" },
  { id: "status", label: "Status", width: "72px" },
];

export function AutomationsList({ loaded }: { loaded: Result<LoadedAutomations> }) {
  const can = useCan();
  const { slug } = useOrganization();
  if (!can("settings:manage")) {
    return (
      <Frame>
        <ListTable label="Automations" columns={COLUMNS}>
          <ListTableEmpty title="Your role cannot change automations." />
        </ListTable>
      </Frame>
    );
  }
  if (!loaded.ok) {
    return (
      <Frame>
        <DidNotLoad error={loaded.error} title="Automations did not load" />
      </Frame>
    );
  }
  const { apps, automations, runs } = loaded.data;
  return (
    <Frame>
      <PageActions>
        <NewAutomation apps={apps} />
      </PageActions>
      <ListTable label="Automations" columns={COLUMNS}>
        {automations.length ? (
          <ListTableBody>
            {automations.map(({ key, app, name, objectName, live }) => (
              <ListTableRow key={key}>
                <ListTableCell>
                  <Link
                    to="/$org/apps/$appId/draft/edit"
                    params={{ org: slug, appId: app.id }}
                    search={{ part: "automations" }}
                    className="list-table__link"
                  >
                    <CellStack
                      lead={
                        <Tile square>
                          <Icon name={APP_ICON[app.icon]} size={16} {...icon} />
                        </Tile>
                      }
                      title={name}
                      sub={`${app.name} · ${objectName}`}
                    />
                  </Link>
                </ListTableCell>
                <ListTableCell>
                  <span className="products-status">
                    <Dot tone={live ? "good" : "warning"} />
                    {live ? "Live" : "Draft"}
                  </span>
                </ListTableCell>
              </ListTableRow>
            ))}
          </ListTableBody>
        ) : (
          <ListTableEmpty title="No automations yet" />
        )}
      </ListTable>
      {can("members:read") ? <AppRuns runs={runs} /> : null}
    </Frame>
  );
}

export function AutomationsLoading() {
  return (
    <Frame>
      <ListTable label="Automations" columns={COLUMNS}>
        <ListTableLoading rows={4} label="Loading automations" />
      </ListTable>
    </Frame>
  );
}

function Frame({ children }: { children: ReactNode }) {
  return (
    <div className="page app-page">
      <RecordBackdrop record="app" />
      <header className="app-page__head">
        <h1>Automations</h1>
      </header>
      {children}
    </div>
  );
}

function NewAutomation({ apps }: { apps: readonly Schemas["AppSummary"][] }) {
  const { slug } = useOrganization();
  const navigate = useNavigate();
  const [only] = apps;
  if (!only) {
    return (
      <Link to="/$org/apps/new" params={{ org: slug }} className={buttonVariants({ size: "compact" })}>
        New app
      </Link>
    );
  }
  if (apps.length === 1) {
    return (
      <Link
        to="/$org/apps/$appId/draft/edit"
        params={{ org: slug, appId: only.id }}
        search={{ part: "automations" }}
        className={buttonVariants({ size: "compact" })}
      >
        New automation
      </Link>
    );
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger className={buttonVariants({ size: "compact" })}>
        New automation
        <Icon name="chevronDown" {...icon} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {apps.map((app) => (
          <DropdownMenuItem
            key={app.id}
            onClick={() =>
              void navigate({ to: "/$org/apps/$appId/draft/edit", params: { org: slug, appId: app.id }, search: { part: "automations" } })
            }
          >
            <Icon name={APP_ICON[app.icon]} {...icon} />
            {app.name}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
