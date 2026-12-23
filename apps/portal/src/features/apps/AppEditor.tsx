import { useRef, useState, type FormEvent } from "react";
import { useBlocker, useNavigate, useRouter } from "@tanstack/react-router";
import type { Schemas } from "@flowfokus/api";
import { DetailHero, DetailLayout, HeroTile } from "@/components/parts/DetailLayout";
import { Button } from "@/components/ui/button";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { SegmentedControl, SegmentedControlItem } from "@/components/ui/segmented-control";
import { Select } from "@/components/ui/select";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { FormNotice } from "../../components/FormNotice";
import { PageActions } from "../../components/PageActions";
import { useToast } from "../../components/Toast";
import { Kbd } from "../../components/ui";
import { saveAppDraft, startApp } from "../../lib/app.functions";
import { useAction } from "../../lib/hooks";
import { useOrganization } from "../../lib/organization";
import { useModKeyLabel, useShortcut } from "../../lib/shortcuts";
import { choices, keyOf } from "../forms/FieldRow";
import { onlySettingsChanged } from "../settings/sections";
import { ActionsEditor, RulesEditor } from "./LogicEditor";
import { AutomationsEditor } from "./AutomationsEditor";
import { ObjectsEditor } from "./ObjectsEditor";
import { PagesEditor, PanelsEditor } from "./PagesEditor";
import { APP_ICON, APP_ICON_LABEL, type AppEdit, appErrorText, appManifest, appProblems, editApp, type EditorPart, fitUses } from "./facts";

type Detail = Schemas["AppDetail"];

const FORM_ID = "app-form";
export const PARTS: Record<EditorPart, string> = { objects: "Objects", rules: "Rules", actions: "Actions", automations: "Automations", pages: "Pages", panels: "Member page" };
const NO_PROBLEMS: ReturnType<typeof appProblems> = { app: {}, objects: {}, rules: {}, actions: {}, automations: {}, pages: {}, panels: {} };

type Save = { slug: string; manifest: Schemas["AppManifest"]; app: Schemas["AppSummary"] | undefined };
const sendApp = ({ slug, manifest, app }: Save) =>
  app
    ? saveAppDraft({ data: { slug, id: app.id, revision: app.revision, manifest } })
    : startApp({ data: { slug, manifest } });

export function AppEditor({ detail, first = "objects" }: { detail?: Detail; first?: EditorPart }) {
  const { slug } = useOrganization();
  const navigate = useNavigate();
  const router = useRouter();
  const toast = useToast();
  const modKey = useModKeyLabel();
  const save = useAction(sendApp);
  const form = useRef<HTMLFormElement>(null);
  const saved = useRef(false);
  const [opened] = useState(detail);
  const [start] = useState(() => editApp(opened?.draft ?? opened?.live ?? null, opened?.live ?? null));
  const [edit, setEdit] = useState(start);
  const [part, setPart] = useState(first);
  const [checked, setChecked] = useState(false);
  const problems = checked ? appProblems(edit) : NO_PROBLEMS;
  const change = (next: Partial<AppEdit>) => setEdit((current) => fitUses({ ...current, ...next }));
  const dirty = JSON.stringify(edit) !== JSON.stringify(start);
  const blocker = useBlocker({
    shouldBlockFn: ({ current, next }) => dirty && !saved.current && !onlySettingsChanged(current, next),
    enableBeforeUnload: () => dirty && !saved.current,
    withResolver: true,
  });
  useShortcut("Enter", () => form.current?.requestSubmit(), { mod: true, enabled: !save.pending && blocker.status !== "blocked" });

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (save.pending) return;
    const found = appProblems(edit);
    setChecked(true);
    const wrong = (Object.keys(PARTS) as EditorPart[]).find((name) => Object.keys(found[name]).length > 0);
    if (wrong) setPart((current) => (Object.keys(found[current]).length > 0 ? current : wrong));
    if (found.app.name) document.getElementById("app-name")?.focus();
    if (wrong || found.app.name) return;
    const result = await save.run({ slug, manifest: appManifest(edit), app: opened?.app });
    if (!result.ok) return;
    saved.current = true;
    toast.show({ tone: "success", title: `Draft saved · ${result.data.app.name}` });
    await navigate({ to: "/$org/apps/$appId", params: { org: slug, appId: result.data.app.id }, replace: true });
    await router.invalidate();
  }

  return (
    <DetailLayout record="app" className="program-form">
      <DetailHero tile={<HeroTile icon={APP_ICON[edit.icon]} />} title={opened ? `Edit ${opened.app.name}` : "New app"} />
      <PageActions>
        <Button
          type="submit"
          form={FORM_ID}
          size="compact"
          className="program-form__submit"
          disabled={save.pending}
          aria-busy={save.pending || undefined}
          aria-keyshortcuts="Meta+Enter Control+Enter"
        >
          {save.pending ? (
            <>
              <span className="spinner" aria-hidden="true" />
              Saving…
            </>
          ) : (
            <>
              Save draft
              <Kbd>{modKey}↵</Kbd>
            </>
          )}
        </Button>
      </PageActions>
      <form
        id={FORM_ID}
        ref={form}
        className="program-form__form settings-form-dialog form-dialog"
        onSubmit={(event) => void submit(event)}
        noValidate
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
      </form>
      <ConfirmDialog
        open={blocker.status === "blocked"}
        tone="critical"
        title="Discard these changes?"
        confirmLabel="Discard"
        cancelLabel="Keep editing"
        onConfirm={() => blocker.proceed?.()}
        onCancel={() => blocker.reset?.()}
      />
    </DetailLayout>
  );
}
