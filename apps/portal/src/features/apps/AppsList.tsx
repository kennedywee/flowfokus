import { Link } from "@tanstack/react-router";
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
import { Dot, Tile, type DotTone } from "@/components/parts/marks";
import { Icon } from "@/components/ui/icon";
import { useCan, useOrganization, usePageLabel } from "../../lib/organization";
import type { Result } from "../../lib/result";
import { ListFrame, NewLink } from "../build/ListFrame";
import { DidNotLoad } from "../build/States";
import { APP_ICON, appState, openFirst } from "./facts";

const icon = { "aria-hidden": true, focusable: false } as const;

export const APP_COLUMNS: ListColumn[] = [
  { id: "name", label: "App" },
  { id: "status", label: "Status", width: "160px" },
];

function stateTone({ archived_at, live_version }: Schemas["AppSummary"]): DotTone {
  if (archived_at) return "neutral";
  return live_version === null ? "warning" : "good";
}

export function AppsList({ apps }: { apps: Result<Schemas["AppSummary"][]> }) {
  const title = usePageLabel("/$org/apps");
  const can = useCan();
  const { slug } = useOrganization();
  if (!can("settings:manage")) {
    return (
      <ListFrame title={title}>
        <ListTable label="Apps" columns={APP_COLUMNS}>
          <ListTableEmpty title="Your role cannot change apps." />
        </ListTable>
      </ListFrame>
    );
  }
  if (!apps.ok) {
    return (
      <ListFrame title={title}>
        <DidNotLoad error={apps.error} title="Apps did not load" />
      </ListFrame>
    );
  }
  const shown = openFirst(apps.data.filter(({ purpose }) => purpose !== "business"));
  return (
    <ListFrame title={title} action={<NewLink to="/$org/apps/new">New app</NewLink>}>
      <ListTable label="Apps" columns={APP_COLUMNS}>
        {shown.length ? (
          <ListTableBody>
            {shown.map((app) => (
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
          <ListTableEmpty title="No apps yet" action={<NewLink to="/$org/apps/new" secondary>New app</NewLink>} />
        )}
      </ListTable>
    </ListFrame>
  );
}
