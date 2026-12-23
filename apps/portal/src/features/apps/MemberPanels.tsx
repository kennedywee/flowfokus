import { useCallback, useState } from "react";
import type { Schemas } from "@flowfokus/api";
import { Button } from "@/components/ui/button";
import { listAppPanels } from "../../lib/app.functions";
import { failureMessage } from "../../lib/format";
import { useLoaded } from "../../lib/hooks";
import { useCan, useOrganization } from "../../lib/organization";
import { Empty, Section } from "../members/Section";
import { EntryDialog } from "../objects/EntryDialog";
import { AppTable } from "./AppTable";

type Member = Pick<Schemas["Member"], "id" | "name">;

export function MemberPanels({ member }: { member: Member }) {
  const { features } = useOrganization();
  return features.includes("apps") ? <Panels member={member} /> : null;
}

function Panels({ member }: { member: Member }) {
  const { slug } = useOrganization();
  const load = useCallback(() => listAppPanels({ data: { slug, id: member.id } }), [slug, member.id]);
  const { data, reload, loaderRef } = useLoaded(load);
  return (
    <div className="app-panels" ref={loaderRef}>
      {data && !data.ok ? <Empty>The app panels did not load. {failureMessage(data.error)}</Empty> : null}
      {data?.ok
        ? data.data.map((panel, index) => (
            <Panel key={index} id={`app-panel-${index}`} panel={panel} member={member} onChanged={() => void reload()} />
          ))
        : null}
    </div>
  );
}

function Panel({ id, panel, member, onChanged }: { id: string; panel: Schemas["AppPanel"]; member: Member; onChanged: () => void }) {
  const canWrite = useCan()("members:create");
  const [editing, setEditing] = useState<Schemas["ObjectEntry"] | "new" | null>(null);
  const { table, reference_field } = panel;
  if (!table.object_id) return null;
  return (
    <Section
      id={id}
      title={table.title}
      action={
        canWrite ? (
          <Button type="button" variant="ghost" size="compact" onClick={() => setEditing("new")}>
            Add {table.object_name.toLowerCase()}
          </Button>
        ) : null
      }
    >
      {table.entries.length ? <AppTable table={table} onOpen={setEditing} onChanged={onChanged} /> : <Empty>No entries yet.</Empty>}
      {editing ? (
        <EntryDialog
          object={{ id: table.object_id, name: table.object_name, fields: table.fields }}
          entry={editing === "new" ? undefined : editing}
          preset={{ [reference_field]: { target: "member", id: member.id, name: member.name } }}
          editable={canWrite}
          onClose={() => setEditing(null)}
          onSaved={onChanged}
        />
      ) : null}
    </Section>
  );
}
