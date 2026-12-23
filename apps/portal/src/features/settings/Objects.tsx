import { useCallback, useState } from "react";
import type { Schemas } from "@flowfokus/api";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { failureMessage } from "../../lib/format";
import { useLoaded } from "../../lib/hooks";
import { useCan, useOrganization } from "../../lib/organization";
import { listEntries, listObjects } from "../../lib/staff.functions";
import { entryText } from "../objects/facts";
import { EntryDialog } from "../objects/EntryDialog";
import { ObjectDialog } from "../objects/ObjectDialog";
import { LockLine, SettingsPage, SettingsPageAction } from "./SettingsPage";

type Definition = Schemas["ObjectDefinition"];
type Entry = Schemas["ObjectEntry"];
const icon = { "aria-hidden": true, focusable: false } as const;

export function Objects() {
  const { slug } = useOrganization();
  const editable = useCan()("settings:manage");
  const load = useCallback(() => listObjects({ data: { slug } }), [slug]);
  const { data, reload, loaderRef } = useLoaded(load);
  const [open, setOpen] = useState<Definition | null>(null);
  const [adding, setAdding] = useState(false);
  const objects = data?.ok ? data.data : null;

  if (open) {
    return (
      <Entries
        key={open.id}
        object={open}
        editable={editable}
        onBack={() => setOpen(null)}
        onDefined={setOpen}
        onChanged={() => void reload()}
      />
    );
  }
  return (
    <SettingsPage
      title="Custom objects"
      containerRef={loaderRef}
      action={editable && objects ? <SettingsPageAction onClick={() => setAdding(true)}>New object</SettingsPageAction> : null}
    >
      {data === null ? <p className="settings-empty" role="status">Loading objects…</p> : null}
      {data && !data.ok ? (
        <p className="settings-empty" role="alert">
          The objects did not load. {failureMessage(data.error)}
        </p>
      ) : null}
      {objects && objects.length === 0 ? <p className="settings-empty">No objects yet.</p> : null}
      {objects && objects.length > 0 ? (
        <section className="settings-list" aria-label="Custom objects">
          <ul className="settings-rows">
            {objects.map((object) => (
              <li key={object.id}>
                <Row
                  name={object.name}
                  detail={`${object.entry_count} ${object.entry_count === 1 ? "entry" : "entries"}`}
                  label={`Open ${object.name}`}
                  onOpen={() => setOpen(object)}
                />
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {editable ? null : <LockLine>View only.</LockLine>}
      {adding ? (
        <ObjectDialog
          onClose={() => setAdding(false)}
          onSaved={(saved) => {
            void reload();
            setOpen(saved);
          }}
        />
      ) : null}
    </SettingsPage>
  );
}

function Entries({
  object,
  editable,
  onBack,
  onDefined,
  onChanged,
}: {
  object: Definition;
  editable: boolean;
  onBack: () => void;
  onDefined: (saved: Definition) => void;
  onChanged: () => void;
}) {
  const { slug } = useOrganization();
  const canWrite = useCan()("members:create");
  const load = useCallback(() => listEntries({ data: { slug, id: object.id } }), [slug, object.id]);
  const { data, reload, loaderRef } = useLoaded(load);
  const [editing, setEditing] = useState<Entry | "new" | null>(null);
  const [changing, setChanging] = useState(false);
  const entries = data?.ok ? data.data : null;

  return (
    <SettingsPage
      title={object.name}
      containerRef={loaderRef}
      back={{ label: "Custom objects", onClick: onBack }}
      action={
        <div className="settings-page__actions">
          {editable ? (
            <Button type="button" variant="ghost" size="compact" onClick={() => setChanging(true)}>
              Edit object
            </Button>
          ) : null}
          {canWrite ? <SettingsPageAction onClick={() => setEditing("new")}>Add entry</SettingsPageAction> : null}
        </div>
      }
    >
      {data === null ? <p className="settings-empty" role="status">Loading entries…</p> : null}
      {data && !data.ok ? (
        <p className="settings-empty" role="alert">
          The entries did not load. {failureMessage(data.error)}
        </p>
      ) : null}
      {entries && entries.length === 0 ? <p className="settings-empty">No entries yet.</p> : null}
      {entries && entries.length > 0 ? (
        <section className="settings-list" aria-label={object.name}>
          <ul className="settings-rows">
            {entries.map((entry) => (
              <li key={entry.id}>
                <Row
                  name={entry.display_name}
                  detail={entrySummary(object, entry)}
                  label={`Open ${entry.display_name}`}
                  onOpen={() => setEditing(entry)}
                />
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {canWrite ? null : <LockLine>View only.</LockLine>}
      {editing ? (
        <EntryDialog
          object={object}
          entry={editing === "new" ? undefined : editing}
          editable={canWrite}
          onClose={() => setEditing(null)}
          onSaved={() => {
            void reload();
            onChanged();
          }}
        />
      ) : null}
      {changing ? (
        <ObjectDialog
          object={object}
          onClose={() => setChanging(false)}
          onSaved={(saved) => {
            onDefined(saved);
            void reload();
            onChanged();
          }}
          onArchived={() => {
            onBack();
            onChanged();
          }}
        />
      ) : null}
    </SettingsPage>
  );
}

function entrySummary(object: Definition, entry: Entry): string {
  const naming = object.fields.find(({ kind }) => kind === "text")?.id;
  return object.fields
    .filter(({ id, kind }) => id !== naming && kind !== "long_text" && entry.values[id] !== undefined)
    .slice(0, 3)
    .map(({ id, kind, label }) => (kind === "checkbox" ? `${label}: ` : "") + entryText(entry, { id, kind }))
    .join(" · ");
}

function Row({ name, detail, label, onOpen }: { name: string; detail: string; label: string; onOpen: () => void }) {
  return (
    <button type="button" className="settings-row-item settings-locations__grid" aria-label={label} onClick={onOpen}>
      <Icon name="customItem" className="settings-locations__pin" {...icon} />
      <span className="settings-row-text">
        <span className="settings-row-text__name">{name}</span>
        {detail ? <span className="settings-row-text__sub">{detail}</span> : null}
      </span>
      <Icon name="chevronRight" className="settings-rows__chevron" {...icon} />
    </button>
  );
}
