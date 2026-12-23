import { useCallback, useState } from "react";
import type { Schemas } from "@flowfokus/api";
import { Icon } from "@/components/ui/icon";
import { failureMessage } from "../../lib/format";
import { useLoaded } from "../../lib/hooks";
import { useCan, useOrganization } from "../../lib/organization";
import { listForms, listPrograms } from "../../lib/staff.functions";
import { FormDialog } from "../forms/FormDialog";
import { formSummary } from "../forms/facts";
import { LockLine, SettingsPage, SettingsPageAction } from "./SettingsPage";

type Form = Schemas["Form"];
const icon = { "aria-hidden": true, focusable: false } as const;

export function Forms() {
  const { slug } = useOrganization();
  const editable = useCan()("settings:manage");
  const loadForms = useCallback(async () => {
    const [forms, programs] = await Promise.all([listForms({ data: { slug } }), listPrograms({ data: { slug } })]);
    if (!forms.ok) return forms;
    if (!programs.ok) return programs;
    return { ok: true, data: { forms: forms.data, programs: programs.data } } as const;
  }, [slug]);
  const { data, reload, loaderRef } = useLoaded(loadForms);
  const [editing, setEditing] = useState<Form | "new" | null>(null);
  const loaded = data?.ok ? data.data : null;
  const programNames = new Map(loaded?.programs.map((program) => [program.id, program.name]));

  return (
    <SettingsPage
      title="Forms"
      containerRef={loaderRef}
      action={editable && loaded ? <SettingsPageAction onClick={() => setEditing("new")}>New form</SettingsPageAction> : null}
    >
      {data === null ? <p className="settings-empty" role="status">Loading forms…</p> : null}
      {data && !data.ok ? (
        <p className="settings-empty" role="alert">
          The forms did not load. {failureMessage(data.error)}
        </p>
      ) : null}
      {loaded && loaded.forms.length === 0 ? <p className="settings-empty">No forms yet.</p> : null}
      {loaded && loaded.forms.length > 0 ? (
        <section className="settings-list" aria-label="Forms">
          <ul className="settings-rows">
            {loaded.forms.map((form) => (
              <li key={form.id}>
                <FormRow form={form} summary={formSummary(form, programNames)} onEdit={editable ? () => setEditing(form) : undefined} />
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {editable ? null : <LockLine>View only.</LockLine>}
      {editing && loaded ? (
        <FormDialog
          form={editing === "new" ? undefined : editing}
          programs={loaded.programs}
          onClose={() => setEditing(null)}
          onSaved={() => void reload()}
        />
      ) : null}
    </SettingsPage>
  );
}

function FormRow({ form, summary, onEdit }: { form: Form; summary: string; onEdit: (() => void) | undefined }) {
  const body = (
    <>
      <Icon name="customItem" className="settings-locations__pin" {...icon} />
      <span className="settings-row-text">
        <span className="settings-row-text__name">{form.name}</span>
        <span className="settings-row-text__sub">{summary}</span>
      </span>
      {onEdit ? <Icon name="chevronRight" className="settings-rows__chevron" {...icon} /> : <span aria-hidden="true" />}
    </>
  );
  if (!onEdit) return <div className="settings-row-item settings-locations__grid">{body}</div>;
  return (
    <button type="button" className="settings-row-item settings-locations__grid" aria-label={`Edit ${form.name}`} onClick={onEdit}>
      {body}
    </button>
  );
}
