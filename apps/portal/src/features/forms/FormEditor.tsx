import { useRef, useState } from "react";
import { useNavigate, useRouter } from "@tanstack/react-router";
import type { Schemas } from "@flowfokus/api";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Icon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import { MultiSelect, Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { FormNotice } from "../../components/FormNotice";
import { useToast } from "../../components/Toast";
import { useAction } from "../../lib/hooks";
import { useOrganization } from "../../lib/organization";
import { archiveForm, saveForm } from "../../lib/staff.functions";
import { useDraftSaved } from "../assistant/useDraftSaved";
import { ArchiveMenu } from "../build/ArchiveMenu";
import { EditorPage } from "../build/EditorPage";
import {
  ASKED_LABEL,
  draftForm,
  editForm,
  type FieldDraft,
  formBody,
  formEditProblems,
  newField,
} from "./facts";
import { choices, FieldRow, keyOf, MAX_FIELDS } from "./FieldRow";

const sendForm = (input: Parameters<typeof saveForm>[0]["data"]) => saveForm({ data: input });

export function FormEditor({
  form,
  draft,
  programs,
}: {
  form?: Schemas["Form"];
  draft?: Schemas["FormInput"];
  programs: Schemas["ProgramListItem"][];
}) {
  const { slug } = useOrganization();
  const toast = useToast();
  const save = useAction(sendForm);
  const navigate = useNavigate();
  const router = useRouter();
  const draftSaved = useDraftSaved();
  const leaving = useRef(false);
  const [start] = useState(() => (draft ? draftForm(draft) : editForm(form)));
  const [edit, setEdit] = useState(start);
  const [problems, setProblems] = useState<Record<string, string>>({});
  const change = (next: Partial<typeof edit>) => setEdit((current) => ({ ...current, ...next }));
  const clearProblem = (key: string) => setProblems(({ [key]: _fixed, ...others }) => others);
  const changeField = (key: string, next: Partial<FieldDraft>) => {
    clearProblem(key);
    setEdit((current) => ({
      ...current,
      fields: current.fields.map((field) => (field.key === key ? { ...field, ...next } : field)),
    }));
  };

  async function leave() {
    leaving.current = true;
    await navigate({ to: "/$org/forms", params: { org: slug }, replace: true });
    await router.invalidate();
  }

  async function submit() {
    const found = formEditProblems(edit);
    setProblems(found);
    if (Object.keys(found).length > 0) return;
    const result = await save.run({ slug, ...(form ? { id: form.id } : {}), ...formBody(edit) });
    if (!result.ok) return;
    draftSaved();
    toast.show({ tone: "success", title: `${form ? "Form saved" : "Form added"} · ${result.data.name}` });
    await leave();
  }

  return (
    <EditorPage
      title={form ? `Edit ${form.name}` : "New form"}
      icon="customItem"
      submit={form ? "Save form" : "Add form"}
      dirty={JSON.stringify(edit) !== JSON.stringify(start)}
      leaving={leaving}
      pending={save.pending}
      onSubmit={submit}
      actions={
        form ? (
          <ArchiveMenu
            noun="form"
            name={form.name}
            send={() => archiveForm({ data: { slug, id: form.id } })}
            onArchived={() => void leave()}
          />
        ) : null
      }
    >
      <Field>
        <FieldLabel htmlFor="form-name">Name</FieldLabel>
        <Input
          id="form-name"
          className="settings-input"
          value={edit.name}
          maxLength={100}
          autoFocus={!draft}
          disabled={save.pending}
          aria-invalid={problems.name ? true : undefined}
          aria-describedby={problems.name ? "form-name-error" : undefined}
          onChange={(event) => {
            clearProblem("name");
            change({ name: event.target.value });
          }}
        />
        <FieldError id="form-name-error">{problems.name}</FieldError>
      </Field>
      <Field>
        <FieldLabel htmlFor="form-body">
          Text to read first <span className="settings-field__optional">Optional</span>
        </FieldLabel>
        <Textarea
          id="form-body"
          className="settings-input"
          rows={4}
          maxLength={20000}
          value={edit.body}
          disabled={save.pending}
          onChange={(event) => change({ body: event.target.value })}
        />
      </Field>
      <div className="form-dialog__pair">
        <Field>
          <FieldLabel htmlFor="form-asked">Filled in</FieldLabel>
          <Select
            id="form-asked"
            className="settings-select"
            value={edit.asked}
            options={choices(ASKED_LABEL)}
            disabled={save.pending}
            onValueChange={(value) => change({ asked: keyOf(ASKED_LABEL, value) })}
          />
        </Field>
        {edit.asked === "never" ? null : (
          <Field>
            <FieldLabel htmlFor="form-programs">Programs</FieldLabel>
            <MultiSelect
              id="form-programs"
              className="settings-select"
              values={edit.programIds}
              options={programs.map(({ id, name }) => ({ value: id, label: name }))}
              placeholder="Every program"
              disabled={save.pending}
              onValuesChange={(programIds) => change({ programIds })}
            />
          </Field>
        )}
      </div>
      <label className="form-question__toggle">
        <Checkbox checked={edit.onNewMember} disabled={save.pending} onCheckedChange={(next) => change({ onNewMember: next === true })} />
        Fill in when adding a member
      </label>
      <fieldset className="form-dialog__fields" disabled={save.pending}>
        <legend>Questions</legend>
        {edit.fields.map((field, index) => (
          <FieldRow
            key={field.key}
            noun="Question"
            field={field}
            number={index + 1}
            problem={problems[field.key]}
            onChange={(next) => changeField(field.key, next)}
            onRemove={
              edit.fields.length > 1 ? () => change({ fields: edit.fields.filter((item) => item.key !== field.key) }) : undefined
            }
          />
        ))}
        <div>
          <Button
            type="button"
            variant="secondary"
            size="compact"
            disabled={edit.fields.length >= MAX_FIELDS}
            onClick={() => change({ fields: [...edit.fields, newField()] })}
          >
            <Icon name="plus" aria-hidden="true" focusable="false" />
            Add question
          </Button>
        </div>
      </fieldset>
      {save.error ? (
        <FormNotice
          title="The form was not saved"
          error={save.error}
          text={save.error.details?.fields ? `Question ${save.error.details.fields[0]}.` : undefined}
        />
      ) : null}
    </EditorPage>
  );
}
