import { useCallback, useState } from "react";
import type { Schemas } from "@flowfokus/api";
import { Button } from "@/components/ui/button";
import { listAppPanels } from "../../lib/app.functions";
import { failureMessage } from "../../lib/format";
import { useLoaded } from "../../lib/hooks";
import { useCan, useOrganization } from "../../lib/organization";
import { Empty, Section } from "../members/Section";
import { EntryDialog } from "../objects/EntryDialog";
import { CustomView } from "../views/CustomView";
import { AppTable } from "./AppTable";
import { useRecordOpener } from "./useRecordOpener";

interface AppRecord {
  screen: Schemas["ScreenName"];
  id: string;
  name: string;
}

export function RecordPanels(record: AppRecord) {
  const canRead = useCan()("members:read");
  return canRead ? <Panels key={record.id} {...record} /> : null;
}

function Panels(record: AppRecord) {
  const { screen, id } = record;
  const { slug } = useOrganization();
  const load = useCallback(() => listAppPanels({ data: { slug, screen, id } }), [slug, screen, id]);
  const { data, reload, loaderRef } = useLoaded(load);
  return (
    <div className="app-panels" ref={loaderRef}>
      {data && !data.ok ? <Empty>The app sections did not load. {failureMessage(data.error)}</Empty> : null}
      {data?.ok
        ? data.data.map((panel, index) => (
            <Panel key={panel.key} id={`app-panel-${index}`} panel={panel} record={record} onChanged={reload} />
          ))
        : null}
    </div>
  );
}

function Panel({ id, panel, record, onChanged }: { id: string; panel: Schemas["AppPanel"]; record: AppRecord; onChanged: () => Promise<void> }) {
  const canWrite = useCan()("members:create");
  const [editing, setEditing] = useState<Schemas["ObjectEntry"] | "new" | null>(null);
  const { table, reference_field, view, app } = panel;
  const openRecord = useRecordOpener(table.record);
  const object = table.object_id ? { id: table.object_id, name: table.object_name, fields: table.fields } : null;
  const onOpen = openRecord ?? setEditing;
  return (
    <Section
      id={id}
      title={table.title}
      action={
        canWrite && object && !view ? (
          <Button type="button" variant="ghost" size="compact" onClick={() => setEditing("new")}>
            Add {table.object_name.toLowerCase()}
          </Button>
        ) : null
      }
    >
      {view ? (
        <CustomView view={view} app={app} draft={false} onOpen={onOpen} onChanged={onChanged} />
      ) : table.entries.length ? (
        <AppTable table={table} onOpen={onOpen} onChanged={onChanged} />
      ) : (
        <Empty>No entries yet.</Empty>
      )}
      {object && editing ? (
        <EntryDialog
          object={object}
          entry={editing === "new" ? undefined : editing}
          preset={{ [reference_field]: { target: record.screen, id: record.id, name: record.name } }}
          editable={canWrite}
          onClose={() => setEditing(null)}
          onSaved={onChanged}
        />
      ) : null}
    </Section>
  );
}
