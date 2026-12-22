import { useState } from "react";
import type { Schemas } from "@flowfokus/api";
import { Button } from "@/components/ui/button";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Icon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import { FormNotice } from "../../components/FormNotice";
import { useToast } from "../../components/Toast";
import { SubmitButton } from "../../components/ui";
import { useAction } from "../../lib/hooks";
import { useOrganization } from "../../lib/organization";
import { archiveObject, saveObject } from "../../lib/staff.functions";
import { type FieldDraft, newField } from "../forms/facts";
import { FieldRow, MAX_FIELDS } from "../forms/FieldRow";
import { SaleDialog } from "../sales/SaleDialogs";
import { ArchiveButton } from "./ArchiveButton";
import { editObject, objectBody, objectErrorText, objectProblems } from "./facts";

const sendObject = (input: Parameters<typeof saveObject>[0]["data"]) => saveObject({ data: input });

export function ObjectDialog({
  object,
  onClose,
  onSaved,
  onArchived,
}: {
  object?: Schemas["ObjectDefinition"];
  onClose: () => void;
  onSaved: (saved: Schemas["ObjectDefinition"]) => void;
  onArchived?: () => void;
}) {
  const { slug } = useOrganization();
  const toast = useToast();
  const save = useAction(sendObject);
  const [edit, setEdit] = useState(() => editObject(object));
  const [problems, setProblems] = useState<Record<string, string>>({});
  const clearProblem = (key: string) => setProblems(({ [key]: _fixed, ...others }) => others);
  const setFields = (change: (fields: FieldDraft[]) => FieldDraft[]) =>
    setEdit((current) => ({ ...current, fields: change(current.fields) }));

  async function submit() {
    const found = objectProblems(edit);
    setProblems(found);
    if (Object.keys(found).length > 0) return;
    const result = await save.run({ slug, ...(object ? { id: object.id } : {}), ...objectBody(edit) });
    if (!result.ok) return;
    toast.show({ tone: "success", title: `${object ? "Object saved" : "Object added"} · ${result.data.name}` });
    onSaved(result.data);
    onClose();
  }

  return (
    <SaleDialog
      title={object ? `Edit ${object.name}` : "New object"}
      wide
      className="settings-form-dialog form-dialog"
      pending={save.pending}
      onClose={onClose}
      onSubmit={() => void submit()}
      submit={() => (
        <SubmitButton compact pending={save.pending} pendingLabel="Saving…">
          {object ? "Save object" : "Add object"}
        </SubmitButton>
      )}
    >
      <Field>
        <FieldLabel htmlFor="object-name">Name</FieldLabel>
        <Input
          id="object-name"
          className="settings-input"
          value={edit.name}
          maxLength={100}
          autoFocus
          disabled={save.pending}
          aria-invalid={problems.name ? true : undefined}
          aria-describedby={problems.name ? "object-name-error" : undefined}
          onChange={(event) => {
            clearProblem("name");
            setEdit((current) => ({ ...current, name: event.target.value }));
          }}
        />
        <FieldError id="object-name-error">{problems.name}</FieldError>
      </Field>
      <fieldset className="form-dialog__fields" disabled={save.pending}>
        <legend>Fields</legend>
        {edit.fields.map((field, index) => (
          <FieldRow
            key={field.key}
            noun="Field"
            field={field}
            number={index + 1}
            problem={problems[field.key]}
            onChange={(next) => {
              clearProblem(field.key);
              setFields((fields) => fields.map((item) => (item.key === field.key ? { ...item, ...next } : item)));
            }}
            onRemove={
              edit.fields.length > 1 ? () => setFields((fields) => fields.filter(({ key }) => key !== field.key)) : undefined
            }
          />
        ))}
        <div>
          <Button
            type="button"
            variant="secondary"
            size="compact"
            disabled={edit.fields.length >= MAX_FIELDS}
            onClick={() => setFields((fields) => [...fields, newField()])}
          >
            <Icon name="plus" aria-hidden="true" focusable="false" />
            Add field
          </Button>
        </div>
      </fieldset>
      {save.error ? (
        <FormNotice
          title="The object was not saved"
          error={save.error}
          text={objectErrorText(save.error.details)}
        />
      ) : null}
      {object ? (
        <ArchiveButton
          noun="object"
          name={object.name}
          disabled={save.pending}
          send={() => archiveObject({ data: { slug, id: object.id } })}
          onArchived={() => {
            onClose();
            onArchived?.();
          }}
        />
      ) : null}
    </SaleDialog>
  );
}
