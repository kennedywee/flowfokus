import { useState } from "react";
import type { Schemas } from "@flowfokus/api";
import { Input } from "@/components/ui/input";
import { FormNotice } from "../../components/FormNotice";
import { Field, SubmitButton } from "../../components/ui";
import type { Failure } from "../../lib/result";
import { readFields, writeFields } from "../apps/business";
import { appErrorText, newObject } from "../apps/facts";
import { fieldProblems, type FieldDraft } from "../forms/facts";
import { FieldList } from "../objects/FieldList";
import { SaleDialog } from "../sales/SaleDialogs";
import { MAX_NAME } from "./sidebar";

type List = Schemas["AppObject"];

const NAME = "list-name";
interface DialogProps {
  onClose: () => void;
  onSave: (list: List) => Promise<Failure | null>;
}

export function ListDialog({ list, onClose, onSave }: DialogProps & { list?: List }) {
  const [start] = useState(() => {
    if (list) return { type: list.type, fields: readFields(list.fields, () => true) };
    const { type, fields } = newObject();
    return { type, fields };
  });
  const [name, setName] = useState(list?.name ?? "");
  const [fields, setFields] = useState<FieldDraft[]>(start.fields);
  const [problems, setProblems] = useState<Record<string, string>>({});
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<Failure | null>(null);

  async function submit() {
    const found = { ...(name.trim() ? {} : { [NAME]: "Enter a name, for example Lockers" }), ...fieldProblems(fields, "Enter a field name") };
    setProblems(found);
    if (Object.keys(found).length > 0) return;
    setPending(true);
    const failure = await onSave({ ...list, type: start.type, name: name.trim(), fields: writeFields(fields) });
    setPending(false);
    setError(failure);
    if (!failure) onClose();
  }

  return (
    <SaleDialog
      title={list ? `${list.name} fields` : "New page"}
      wide
      className="settings-form-dialog form-dialog"
      pending={pending}
      onClose={onClose}
      onSubmit={() => void submit()}
      submit={(shortcut) => (
        <SubmitButton compact pending={pending} pendingLabel="Saving…">
          {list ? "Save fields" : "Add page"}
          {shortcut}
        </SubmitButton>
      )}
    >
      {list ? null : (
        <Field id={NAME} label="Name" error={problems[NAME]}>
          <Input
            id={NAME}
            className="settings-input"
            autoFocus
            maxLength={MAX_NAME}
            value={name}
            aria-invalid={problems[NAME] ? true : undefined}
            aria-describedby={problems[NAME] ? `${NAME}-error` : undefined}
            onChange={(event) => setName(event.target.value)}
          />
        </Field>
      )}
      <FieldList
        fields={fields}
        problems={problems}
        disabled={pending}
        onFixed={(key) => setProblems(({ [key]: _fixed, ...others }) => others)}
        onChange={setFields}
      />
      {error ? <FormNotice title={list ? "The fields were not saved" : "The page was not added"} error={error} text={appErrorText(error.details)} /> : null}
    </SaleDialog>
  );
}
