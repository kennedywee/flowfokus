import { useState } from "react";
import type { Schemas } from "@flowfokus/api";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Icon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import { MultiSelect, Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { FormNotice } from "../../components/FormNotice";
import { useToast } from "../../components/Toast";
import { SubmitButton } from "../../components/ui";
import { failureMessage } from "../../lib/format";
import { useAction } from "../../lib/hooks";
import { useOrganization } from "../../lib/organization";
import { archiveForm, saveForm } from "../../lib/staff.functions";
import { SaleDialog } from "../sales/SaleDialogs";
import {
  ASKED_LABEL,
  editForm,
  FIELD_KIND_LABEL,
  type FieldDraft,
  formBody,
  formEditProblems,
  hasOptions,
  newField,
} from "./facts";

const sendForm = (input: Parameters<typeof saveForm>[0]["data"]) => saveForm({ data: input });
const sendArchive = (input: Parameters<typeof archiveForm>[0]["data"]) => archiveForm({ data: input });

const MAX_FIELDS = 20;
const choices = <K extends string>(labels: Record<K, string>) =>
  (Object.keys(labels) as K[]).map((value) => ({ value, label: labels[value] }));
const keyOf = <K extends string>(labels: Record<K, string>, value: string) =>
  (Object.keys(labels) as K[]).find((key) => key === value);

export function FormDialog({
  form,
  programs,
  onClose,
  onSaved,
}: {
  form?: Schemas["Form"];
  programs: Schemas["ProgramListItem"][];
  onClose: () => void;
  onSaved: () => void;
}) {
  const { slug } = useOrganization();
  const toast = useToast();
  const save = useAction(sendForm);
  const [edit, setEdit] = useState(() => editForm(form));
  const [problems, setProblems] = useState<Record<string, string>>({});
  const [archiving, setArchiving] = useState(false);
  const change = (next: Partial<typeof edit>) => setEdit((current) => ({ ...current, ...next }));
  const clearProblem = (key: string) => setProblems(({ [key]: _fixed, ...others }) => others);
  const changeField = (key: string, next: Partial<FieldDraft>) => {
    clearProblem(key);
    setEdit((current) => ({
      ...current,
      fields: current.fields.map((field) => (field.key === key ? { ...field, ...next } : field)),
    }));
  };

  async function submit() {
    const found = formEditProblems(edit);
    setProblems(found);
    if (Object.keys(found).length > 0) return;
    const result = await save.run({ slug, ...(form ? { id: form.id } : {}), ...formBody(edit) });
    if (!result.ok) return;
    toast.show({ tone: "success", title: `${form ? "Form saved" : "Form added"} · ${result.data.name}` });
    onSaved();
    onClose();
  }

  return (
    <SaleDialog
      title={form ? `Edit ${form.name}` : "New form"}
      wide
      className="settings-form-dialog form-dialog"
      pending={save.pending}
      onClose={onClose}
      onSubmit={() => void submit()}
      submit={() => (
        <SubmitButton compact pending={save.pending} pendingLabel="Saving…">
          {form ? "Save form" : "Add form"}
        </SubmitButton>
      )}
    >
      <Field>
        <FieldLabel htmlFor="form-name">Name</FieldLabel>
        <Input
          id="form-name"
          className="settings-input"
          value={edit.name}
          maxLength={100}
          autoFocus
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
          <QuestionRow
            key={field.key}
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
      {form ? (
        <div>
          <Button type="button" variant="ghost" size="compact" disabled={save.pending} onClick={() => setArchiving(true)}>
            <Icon name="visibility" aria-hidden="true" focusable="false" />
            Archive form…
          </Button>
        </div>
      ) : null}
      {form ? (
        <ArchiveForm
          form={form}
          open={archiving}
          onCancel={() => setArchiving(false)}
          onArchived={() => {
            onSaved();
            onClose();
          }}
        />
      ) : null}
    </SaleDialog>
  );
}

function QuestionRow({
  field,
  number,
  problem,
  onChange,
  onRemove,
}: {
  field: FieldDraft;
  number: number;
  problem: string | undefined;
  onChange: (next: Partial<FieldDraft>) => void;
  onRemove: (() => void) | undefined;
}) {
  const id = `question-${field.key}`;
  const invalid = problem ? { "aria-invalid": true, "aria-describedby": `${id}-error` } : {};
  return (
    <div className="form-question" role="group" aria-label={`Question ${number}`}>
      <Input
        id={id}
        className="settings-input form-question__label"
        aria-label={`Question ${number}`}
        placeholder={`Question ${number}`}
        maxLength={200}
        value={field.label}
        {...invalid}
        onChange={(event) => onChange({ label: event.target.value })}
      />
      <Select
        className="settings-select"
        aria-label={`Answer to question ${number}`}
        value={field.kind}
        options={choices(FIELD_KIND_LABEL)}
        searchable={false}
        disabled={field.id !== undefined}
        onValueChange={(value) => onChange({ kind: keyOf(FIELD_KIND_LABEL, value) })}
      />
      <label className="form-question__toggle">
        <Checkbox checked={field.required} onCheckedChange={(next) => onChange({ required: next === true })} />
        Required
      </label>
      <label className="form-question__toggle">
        <Checkbox checked={field.highlight} onCheckedChange={(next) => onChange({ highlight: next === true })} />
        Show on roster
      </label>
      <Button
        type="button"
        variant="ghost"
        size="compact"
        className="button--icon"
        aria-label={`Remove question ${number}`}
        disabled={!onRemove}
        onClick={onRemove}
      >
        <Icon name="close" aria-hidden="true" focusable="false" />
      </Button>
      {hasOptions(field.kind) ? (
        <Textarea
          className="settings-input form-question__options"
          rows={3}
          aria-label={`Options for question ${number}, one per line`}
          placeholder="One option per line"
          value={field.options}
          onChange={(event) => onChange({ options: event.target.value })}
        />
      ) : null}
      <FieldError id={`${id}-error`} className="form-question__error">
        {problem}
      </FieldError>
    </div>
  );
}

function ArchiveForm({
  form,
  open,
  onCancel,
  onArchived,
}: {
  form: Schemas["Form"];
  open: boolean;
  onCancel: () => void;
  onArchived: () => void;
}) {
  const { slug } = useOrganization();
  const toast = useToast();
  const archive = useAction(sendArchive);
  return (
    <ConfirmDialog
      open={open}
      tone="critical"
      title={`Archive ${form.name}?`}
      confirmLabel="Archive"
      pendingLabel="Archiving…"
      pending={archive.pending}
      onConfirm={async () => {
        const result = await archive.run({ slug, id: form.id });
        if (!result.ok) return;
        toast.show({ tone: "success", title: `Form archived · ${form.name}` });
        onArchived();
      }}
      onCancel={onCancel}
    >
      {archive.error ? <p role="alert">{failureMessage(archive.error)}</p> : null}
    </ConfirmDialog>
  );
}
