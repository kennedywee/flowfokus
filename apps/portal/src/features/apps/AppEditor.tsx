import { useState } from "react";
import type { Schemas } from "@flowfokus/api";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { SegmentedControl, SegmentedControlItem } from "@/components/ui/segmented-control";
import { Select } from "@/components/ui/select";
import { FormNotice } from "../../components/FormNotice";
import { useToast } from "../../components/Toast";
import { SubmitButton } from "../../components/ui";
import { saveAppDraft, startApp } from "../../lib/app.functions";
import { useAction } from "../../lib/hooks";
import { useOrganization } from "../../lib/organization";
import { choices, keyOf } from "../forms/FieldRow";
import { SaleDialog } from "../sales/SaleDialogs";
import { ActionsEditor, RulesEditor } from "./LogicEditor";
import { AutomationsEditor } from "./AutomationsEditor";
import { ObjectsEditor } from "./ObjectsEditor";
import { PagesEditor, PanelsEditor } from "./PagesEditor";
import { APP_ICON_LABEL, type AppEdit, appErrorText, appManifest, appProblems, editApp, type EditorPart, fitUses } from "./facts";

type Detail = Schemas["AppDetail"];

const PARTS: Record<EditorPart, string> = { objects: "Objects", rules: "Rules", actions: "Actions", automations: "Automations", pages: "Pages", panels: "Member page" };
const NO_PROBLEMS: ReturnType<typeof appProblems> = { app: {}, objects: {}, rules: {}, actions: {}, automations: {}, pages: {}, panels: {} };

type Save = { slug: string; manifest: Schemas["AppManifest"]; app: Schemas["AppSummary"] | undefined };
const sendApp = ({ slug, manifest, app }: Save) =>
  app
    ? saveAppDraft({ data: { slug, id: app.id, revision: app.revision, manifest } })
    : startApp({ data: { slug, manifest } });

export function AppEditor({ detail, onClose, onSaved }: { detail?: Detail; onClose: () => void; onSaved: (saved: Detail) => void }) {
  const { slug } = useOrganization();
  const toast = useToast();
  const save = useAction(sendApp);
  const [edit, setEdit] = useState(() => editApp(detail?.draft ?? detail?.live ?? null, detail?.live ?? null));
  const [part, setPart] = useState<EditorPart>("objects");
  const [checked, setChecked] = useState(false);
  const problems = checked ? appProblems(edit) : NO_PROBLEMS;
  const change = (next: Partial<AppEdit>) => setEdit((current) => fitUses({ ...current, ...next }));

  async function submit() {
    const found = appProblems(edit);
    setChecked(true);
    const wrong = (Object.keys(PARTS) as EditorPart[]).find((name) => Object.keys(found[name]).length > 0);
    if (wrong) setPart((current) => (Object.keys(found[current]).length > 0 ? current : wrong));
    if (wrong || found.app.name) return;
    const result = await save.run({ slug, manifest: appManifest(edit), app: detail?.app });
    if (!result.ok) return;
    toast.show({ tone: "success", title: `Draft saved · ${result.data.app.name}` });
    onSaved(result.data);
    onClose();
  }

  return (
    <SaleDialog
      title={detail ? `Edit ${detail.app.name}` : "New app"}
      wide
      className="settings-form-dialog form-dialog"
      pending={save.pending}
      onClose={onClose}
      onSubmit={() => void submit()}
      submit={() => (
        <SubmitButton compact pending={save.pending} pendingLabel="Saving…">
          Save draft
        </SubmitButton>
      )}
    >
      <div className="form-dialog__pair">
        <Field>
          <FieldLabel htmlFor="app-name">Name</FieldLabel>
          <Input
            id="app-name"
            className="settings-input"
            value={edit.name}
            maxLength={60}
            autoFocus
            disabled={save.pending}
            aria-invalid={problems.app.name ? true : undefined}
            aria-describedby={problems.app.name ? "app-name-error" : undefined}
            onChange={(event) => change({ name: event.target.value })}
          />
          <FieldError id="app-name-error">{problems.app.name}</FieldError>
        </Field>
        <Field>
          <FieldLabel htmlFor="app-icon">Icon</FieldLabel>
          <Select
            id="app-icon"
            className="settings-select"
            value={edit.icon}
            options={choices(APP_ICON_LABEL)}
            searchable={false}
            disabled={save.pending}
            onValueChange={(value) => change({ icon: keyOf(APP_ICON_LABEL, value) ?? edit.icon })}
          />
        </Field>
      </div>
      <div className="app-editor__tabs">
        <SegmentedControl aria-label="Part of the app" value={part} onValueChange={(value) => setPart(keyOf(PARTS, String(value)) ?? part)}>
          {(Object.keys(PARTS) as EditorPart[]).map((name) => (
            <SegmentedControlItem key={name} value={name}>
              {PARTS[name]}
            </SegmentedControlItem>
          ))}
        </SegmentedControl>
      </div>
      <fieldset className="app-editor__part" disabled={save.pending} aria-label={PARTS[part]}>
        {part === "objects" ? <ObjectsEditor objects={edit.objects} problems={problems.objects} onChange={(objects) => change({ objects })} /> : null}
        {part === "rules" ? <RulesEditor objects={edit.objects} problems={problems.rules} onChange={(objects) => change({ objects })} /> : null}
        {part === "actions" ? <ActionsEditor objects={edit.objects} problems={problems.actions} onChange={(objects) => change({ objects })} /> : null}
        {part === "automations" ? <AutomationsEditor objects={edit.objects} problems={problems.automations} onChange={(objects) => change({ objects })} /> : null}
        {part === "pages" ? <PagesEditor edit={edit} problems={problems.pages} onChange={(pages) => change({ pages })} /> : null}
        {part === "panels" ? <PanelsEditor edit={edit} problems={problems.panels} onChange={(panels) => change({ panels })} /> : null}
      </fieldset>
      {save.error ? <FormNotice title="The draft was not saved" error={save.error} text={appErrorText(save.error.details)} /> : null}
    </SaleDialog>
  );
}
