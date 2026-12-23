import { Link, useNavigate } from "@tanstack/react-router";
import type { Schemas } from "@flowfokus/api";
import {
  CellStack,
  ListTable,
  ListTableBody,
  ListTableCell,
  ListTableEmpty,
  ListTableRow,
  type ListColumn,
} from "@/components/parts/ListTable";
import { Dot, Tile } from "@/components/parts/marks";
import { buttonVariants } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Icon } from "@/components/ui/icon";
import { PageActions } from "../../components/PageActions";
import { useCan, useOrganization, usePageLabel } from "../../lib/organization";
import type { Result } from "../../lib/result";
import { ListFrame } from "../build/ListFrame";
import { DidNotLoad } from "../build/States";
import { AppRuns } from "./AppRuns";
import type { LoadedAutomations } from "./automationList";
import { APP_ICON } from "./facts";

const icon = { "aria-hidden": true, focusable: false } as const;

export const AUTOMATION_COLUMNS: ListColumn[] = [
  { id: "name", label: "Automation" },
  { id: "status", label: "Status", width: "72px" },
];

export function AutomationsList({ loaded }: { loaded: Result<LoadedAutomations> }) {
  const title = usePageLabel("/$org/automations");
  const can = useCan();
  const { slug } = useOrganization();
  if (!can("settings:manage")) {
    return (
      <ListFrame title={title}>
        <ListTable label="Automations" columns={AUTOMATION_COLUMNS}>
          <ListTableEmpty title="Your role cannot change automations." />
        </ListTable>
      </ListFrame>
    );
  }
  if (!loaded.ok) {
    return (
      <ListFrame title={title}>
        <DidNotLoad error={loaded.error} title="Automations did not load" />
      </ListFrame>
    );
  }
  const { apps, automations, runs } = loaded.data;
  return (
    <ListFrame title={title}>
      <PageActions>
        <NewAutomation apps={apps} />
      </PageActions>
      <ListTable label="Automations" columns={AUTOMATION_COLUMNS}>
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
          <ListTableEmpty title="No automations yet" action={<NewAutomation apps={apps} secondary />} />
        )}
      </ListTable>
      {can("members:read") ? <AppRuns runs={runs} /> : null}
    </ListFrame>
  );
}

function NewAutomation({ apps, secondary = false }: { apps: readonly Schemas["AppSummary"][]; secondary?: boolean }) {
  const button = buttonVariants({ variant: secondary ? "secondary" : "default", size: "compact" });
  const { slug } = useOrganization();
  const navigate = useNavigate();
  const [only] = apps;
  if (!only) {
    return (
      <Link to="/$org/apps/new" params={{ org: slug }} className={button}>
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
        className={button}
      >
        New automation
      </Link>
    );
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger className={button}>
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
