import { Link, useNavigate } from "@tanstack/react-router";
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
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { PageActions } from "../../components/PageActions";
import { useCan, useOrganization, usePageLabel } from "../../lib/organization";
import type { Result } from "../../lib/result";
import { ListFrame } from "../build/ListFrame";
import { DidNotLoad } from "../build/States";
import { createAutomation } from "../../lib/automation.functions";
import { failureMessage } from "../../lib/format";
import { useAction } from "../../lib/hooks";
import { useToast } from "../../components/Toast";
import { FailureNotice } from "../../components/ui";
import { describeTrigger, TRIGGER_LABEL } from "../automations/graph";
import { RunRow } from "../automations/RunHistory";
import { Section } from "../members/Section";
import { AppRunRow } from "./AppRuns";
import type { HistoryItem, LoadedAutomations } from "./automationList";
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
  const { own, automations, runs } = loaded.data;
  return (
    <ListFrame title={title}>
      <PageActions>
        <NewAutomation />
      </PageActions>
      <ListTable label="Automations" columns={AUTOMATION_COLUMNS}>
        {own.length + automations.length ? (
          <ListTableBody>
            {own.map(({ id, name, trigger, enabled, published }) => (
              <ListTableRow key={id}>
                <ListTableCell>
                  <Link to="/$org/automations/$automationId" params={{ org: slug, automationId: id }} className="list-table__link">
                    <CellStack
                      lead={
                        <Tile square>
                          <Icon name="activity" size={16} {...icon} />
                        </Tile>
                      }
                      title={name}
                      sub={`${TRIGGER_LABEL[trigger.type]} · ${describeTrigger(trigger)}`}
                    />
                  </Link>
                </ListTableCell>
                <ListTableCell>
                  <span className="products-status">
                    <Dot tone={enabled ? "good" : published ? "neutral" : "warning"} />
                    {enabled ? "On" : published ? "Off" : "Draft"}
                  </span>
                </ListTableCell>
              </ListTableRow>
            ))}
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
                    {live ? "On" : "Draft"}
                  </span>
                </ListTableCell>
              </ListTableRow>
            ))}
          </ListTableBody>
        ) : (
          <ListTableEmpty title="No automations yet" action={<NewAutomation secondary />} />
        )}
      </ListTable>
      {can("members:read") ? <History runs={runs} /> : null}
    </ListFrame>
  );
}

function History({ runs }: { runs: Result<HistoryItem[]> }) {
  if (!runs.ok) return <FailureNotice error={runs.error} title="The automation history did not load" />;
  if (!runs.data.length) return null;
  return (
    <Section id="automation-history" title="Automation history">
      <ul className="settings-rows">
        {runs.data.map((item) =>
          item.kind === "app" ? <AppRunRow key={item.run.id} run={item.run} /> : <RunRow key={item.run.id} run={item.run} named />,
        )}
      </ul>
    </Section>
  );
}

const sendNew = (slug: string) => createAutomation({ data: { slug } });

function NewAutomation({ secondary = false }: { secondary?: boolean }) {
  const { slug } = useOrganization();
  const navigate = useNavigate();
  const toast = useToast();
  const create = useAction(sendNew);
  async function start() {
    const result = await create.run(slug);
    if (result.ok) await navigate({ to: "/$org/automations/$automationId", params: { org: slug, automationId: result.data.automation.id } });
    else toast.show({ tone: "error", title: "The automation was not created", body: failureMessage(result.error) });
  }
  return (
    <Button
      type="button"
      variant={secondary ? "secondary" : "default"}
      size="compact"
      disabled={create.pending}
      aria-busy={create.pending || undefined}
      onClick={() => void start()}
    >
      New automation
    </Button>
  );
}
