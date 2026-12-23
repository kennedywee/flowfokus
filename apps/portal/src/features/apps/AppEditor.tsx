import { useRef, useState } from "react";
import { useNavigate, useRouter } from "@tanstack/react-router";
import type { Schemas } from "@flowfokus/api";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { SegmentedControl, SegmentedControlItem } from "@/components/ui/segmented-control";
import { Select } from "@/components/ui/select";
import { FormNotice } from "../../components/FormNotice";
import { useToast } from "../../components/Toast";
import { saveAppDraft, startApp } from "../../lib/app.functions";
import { useAction } from "../../lib/hooks";
import { useOrganization } from "../../lib/organization";
import { EditorPage } from "../build/EditorPage";
import { choices, keyOf } from "../forms/FieldRow";
import { ActionsEditor, RulesEditor } from "./LogicEditor";
import { AutomationsEditor } from "./AutomationsEditor";
import type { Picks } from "./automations";
import { ChecksEditor, RecordFieldsEditor, RecordPagesEditor, SidebarEditor } from "./BusinessEditors";
import { hasBusiness } from "./business";
import { CodeEditor } from "./CodeEditor";
import { ObjectsEditor } from "./ObjectsEditor";
import { PagesEditor, PanelsEditor } from "./PagesEditor";
import { SitePagesEditor } from "./SitePagesEditor";
import { APP_ICON, APP_ICON_LABEL, type AppEdit, appErrorText, appManifest, appProblems, editApp, type EditorPart, fitUses } from "./facts";

type Detail = Schemas["AppDetail"];

export const PARTS: Record<EditorPart, string> = { objects: "Objects", rules: "Rules", actions: "Actions", automations: "Automations", checks: "Checks", code: "Code", pages: "Pages", panels: "Sections", sidebar: "Layout", site: "Public site" };
const NO_PROBLEMS: ReturnType<typeof appProblems> = { app: {}, objects: {}, rules: {}, actions: {}, automations: {}, checks: {}, code: {}, pages: {}, panels: {}, sidebar: {}, site: {} };

type Save = { slug: string; manifest: Schemas["AppManifest"]; app: Schemas["AppSummary"] | undefined };
const sendApp = ({ slug, manifest, app }: Save) =>
  app
    ? saveAppDraft({ data: { slug, id: app.id, revision: app.revision, manifest } })
    : startApp({ data: { slug, manifest } });

export function AppEditor({ detail, first = "objects", picks }: { detail?: Detail; first?: EditorPart; picks: Picks }) {
  const { slug } = useOrganization();
  const navigate = useNavigate();
  const router = useRouter();
  const toast = useToast();
  const save = useAction(sendApp);
  const leaving = useRef(false);
  const [opened] = useState(detail);
  const [start] = useState(() => editApp(opened?.draft ?? opened?.live ?? null, opened?.live ?? null));
  const [edit, setEdit] = useState(start);
  const [part, setPart] = useState(first);
  const [checked, setChecked] = useState(false);
  const problems = checked ? appProblems(edit) : NO_PROBLEMS;
  const parts = Object.keys(PARTS) as EditorPart[];
  const change = (next: Partial<AppEdit>) => setEdit((current) => fitUses({ ...current, ...next }));
  const changeBusiness = (next: Partial<AppEdit["business"]>) => change({ business: { ...edit.business, ...next } });
  async function submit() {
    const found = appProblems(edit);
    setChecked(true);
    const wrong = (Object.keys(PARTS) as EditorPart[]).find((name) => Object.keys(found[name]).length > 0);
    if (wrong) setPart((current) => (Object.keys(found[current]).length > 0 ? current : wrong));
    if (found.app.name) document.getElementById("app-name")?.focus();
    if (wrong || found.app.name) return;
    const result = await save.run({ slug, manifest: appManifest(edit), app: opened?.app });
    if (!result.ok) return;
    leaving.current = true;
    toast.show({ tone: "success", title: `Draft saved · ${result.data.app.name}` });
    await navigate({ to: "/$org/apps/$appId", params: { org: slug, appId: result.data.app.id }, replace: true });
    await router.invalidate();
  }

  return (
    <EditorPage
      title={opened ? `Edit ${opened.app.name}` : "New app"}
      icon={APP_ICON[edit.icon]}
      submit="Save draft"
      dirty={JSON.stringify(edit) !== JSON.stringify(start)}
      leaving={leaving}
      pending={save.pending}
      onSubmit={submit}
    >
      {save.error ? <FormNotice title="The draft was not saved" error={save.error} text={appErrorText(save.error.details)} /> : null}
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
          {parts.map((name) => (
            <SegmentedControlItem key={name} value={name}>
              {PARTS[name]}
            </SegmentedControlItem>
          ))}
        </SegmentedControl>
      </div>
      <fieldset className="app-editor__part" disabled={save.pending} aria-label={PARTS[part]}>
        {part === "objects" ? (
          <>
            <ObjectsEditor objects={edit.objects} optional={hasBusiness(edit.business)} problems={problems.objects} onChange={(objects) => change({ objects })} />
            <RecordFieldsEditor recordFields={edit.business.recordFields} problems={problems.objects} onChange={(recordFields) => changeBusiness({ recordFields })} />
          </>
        ) : null}
        {part === "rules" ? <RulesEditor objects={edit.objects} problems={problems.rules} onChange={(objects) => change({ objects })} /> : null}
        {part === "actions" ? <ActionsEditor objects={edit.objects} problems={problems.actions} onChange={(objects) => change({ objects })} /> : null}
        {part === "automations" ? <AutomationsEditor picks={picks} objects={edit.objects} problems={problems.automations} onChange={(objects) => change({ objects })} /> : null}
        {part === "checks" ? <ChecksEditor edit={edit} problems={problems.checks} onChange={(checks) => changeBusiness({ checks })} /> : null}
        {part === "code" ? <CodeEditor edit={edit} problem={problems.code.code} onChange={change} /> : null}
        {part === "pages" ? <PagesEditor edit={edit} problems={problems.pages} onChange={(pages) => change({ pages })} /> : null}
        {part === "panels" ? <PanelsEditor edit={edit} problems={problems.panels} onChange={(panels) => change({ panels })} /> : null}
        {part === "sidebar" ? (
          <>
            <SidebarEditor edit={edit} onChange={(sidebar) => changeBusiness({ sidebar })} />
            {edit.business.sidebar.length ? (
              <RecordPagesEditor recordPages={edit.business.recordPages} onChange={(recordPages) => changeBusiness({ recordPages })} />
            ) : null}
          </>
        ) : null}
        {part === "site" ? <SitePagesEditor edit={edit} problems={problems.site} onChange={(sitePages) => change({ sitePages })} /> : null}
      </fieldset>
    </EditorPage>
  );
}
