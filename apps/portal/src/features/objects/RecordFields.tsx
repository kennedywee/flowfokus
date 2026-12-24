import { useCallback, useState } from "react";
import { formProblems, toFormValues, type Schemas } from "@flowfokus/api";
import { PanelGroup, PanelRow, PanelRows } from "@/components/parts/DetailLayout";
import { Button } from "@/components/ui/button";
import { FormNotice } from "../../components/FormNotice";
import { useToast } from "../../components/Toast";
import { SubmitButton } from "../../components/ui";
import { failureMessage } from "../../lib/format";
import { useAction, useLoaded } from "../../lib/hooks";
import { useCan, useOrganization } from "../../lib/organization";
import { getShape } from "../../lib/shape.functions";
import { getRecordFields, saveRecordFields } from "../../lib/staff.functions";
import { FormFields } from "../forms/FormFields";
import { SaleDialog } from "../sales/SaleDialogs";
import { RecordFieldsDialog } from "../shape/RecordFieldsDialog";
import { useShape } from "../shape/shape";
import { entryDraft, entryText, showsEveryProblem } from "./facts";
import { SCREENS } from "./screens";

const STALE = ["version_conflict", "answers_invalid", "not_found"];

type Target = { screen: Schemas["ScreenName"]; id: string };

export function RecordFields({ screen, id }: Target) {
  return <Fields key={id} screen={screen} id={id} />;
}

function Fields({ screen, id }: Target) {
  const { slug } = useOrganization();
  const editable = useCan()(SCREENS[screen].write);
  const load = useCallback(() => getRecordFields({ data: { slug, screen, id } }), [slug, screen, id]);
  const { data, reload, loaderRef } = useLoaded(load);
  const { customizing } = useShape();
  const [editing, setEditing] = useState<Schemas["RecordFields"] | null>(null);
  const [arranging, setArranging] = useState<Schemas["AppField"][] | null>(null);
  async function arrange() {
    const shape = await getShape({ data: { slug } }).catch(() => null);
    if (shape?.ok) setArranging(shape.data.manifest.record_fields?.[screen] ?? []);
  }
  return (
    <div className="panel-loaded" ref={loaderRef}>
      {data && !data.ok ? (
        <PanelGroup title="Custom fields">
          <p className="panel-group__text">The fields did not load. {failureMessage(data.error)}</p>
        </PanelGroup>
      ) : null}
      {data?.ok && (customizing || data.data.fields.length) ? (
        <PanelGroup
          title="Custom fields"
          action={
            customizing ? (
              <Button type="button" variant="secondary" size="compact" onClick={() => void arrange()}>
                Change fields
              </Button>
            ) : editable ? (
              <Button type="button" variant="ghost" size="compact" aria-label="Edit custom fields" onClick={() => setEditing(data.data)}>
                Edit
              </Button>
            ) : null
          }
        >
          <PanelRows>
            {data.data.fields.map((field) => (
              <PanelRow key={field.id} label={field.label}>
                {entryText(data.data, field)}
              </PanelRow>
            ))}
          </PanelRows>
        </PanelGroup>
      ) : null}
      {arranging ? <RecordFieldsDialog record={screen} fields={arranging} onClose={() => setArranging(null)} /> : null}
      {editing ? <FieldsDialog screen={screen} id={id} record={editing} onClose={() => setEditing(null)} onSaved={reload} /> : null}
    </div>
  );
}

function FieldsDialog({
  screen,
  id,
  record: { fields, values, references, updated_at },
  onClose,
  onSaved,
}: Target & { record: Schemas["RecordFields"]; onClose: () => void; onSaved: () => Promise<void> }) {
  const { slug } = useOrganization();
  const toast = useToast();
  // WHY: The dialog stays open until the panel is fresh, so no one can open the fields with their old values.
  const save = useAction(async (input: Parameters<typeof saveRecordFields>[0]["data"]) => {
    const result = await saveRecordFields({ data: input });
    if (result.ok || STALE.includes(result.error.code)) await onSaved();
    return result;
  });
  const [draft, setDraft] = useState(() => entryDraft(fields, values));
  const [problems, setProblems] = useState<Record<string, string>>({});

  async function submit() {
    const read = toFormValues(fields, draft);
    setProblems(read.problems);
    if (Object.keys(read.problems).length > 0) return;
    const result = await save.run({ slug, screen, id, values: read.values, updatedAt: updated_at });
    if (!result.ok) {
      setProblems(formProblems(result.error.details));
      return;
    }
    toast.show({ tone: "success", title: "Custom fields saved" });
    onClose();
  }

  return (
    <SaleDialog
      title="Custom fields"
      className="settings-form-dialog form-dialog"
      pending={save.pending}
      onClose={onClose}
      onSubmit={() => void submit()}
      submit={() => (
        <SubmitButton compact pending={save.pending} pendingLabel="Saving…">
          Save fields
        </SubmitButton>
      )}
    >
      <FormFields
        fields={fields}
        draft={draft}
        problems={problems}
        disabled={save.pending}
        references={references}
        onChange={(fieldId, answer) => {
          setProblems(({ [fieldId]: _answered, ...others }) => others);
          setDraft((current) => ({ ...current, [fieldId]: answer }));
        }}
      />
      {save.error && !showsEveryProblem(fields, save.error) ? <FormNotice title="The fields were not saved" error={save.error} /> : null}
    </SaleDialog>
  );
}
