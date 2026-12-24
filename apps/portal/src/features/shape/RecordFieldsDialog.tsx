import { useState } from "react";
import type { Schemas } from "@flowfokus/api";
import { FormNotice } from "../../components/FormNotice";
import { SubmitButton } from "../../components/ui";
import type { Failure } from "../../lib/result";
import { type FieldRecord, readFields, RECORD_FIELDS_LABEL, writeFields } from "../apps/business";
import { appErrorText } from "../apps/facts";
import { fieldProblems, newField } from "../forms/facts";
import { FieldList } from "../objects/FieldList";
import { SaleDialog } from "../sales/SaleDialogs";
import { recordFieldChanges } from "./lists";
import { useShape } from "./shape";

export function RecordFieldsDialog({
  record,
  fields: before,
  onClose,
}: {
  record: FieldRecord;
  fields: Schemas["AppField"][];
  onClose: () => void;
}) {
  const { edit } = useShape();
  const [fields, setFields] = useState(() => (before.length > 0 ? readFields(before, () => true) : [newField()]));
  const [problems, setProblems] = useState<Record<string, string>>({});
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<Failure | null>(null);

  async function submit() {
    const found = fieldProblems(fields, "Enter a field name");
    setProblems(found);
    if (Object.keys(found).length > 0) return;
    const next = writeFields(fields);
    if (JSON.stringify(next) === JSON.stringify(before)) return onClose();
    setPending(true);
    const result = await edit((manifest) => recordFieldChanges(manifest, record, next), { quiet: true });
    setPending(false);
    if (result.ok) onClose();
    else setError(result.error);
  }

  return (
    <SaleDialog
      title={RECORD_FIELDS_LABEL[record]}
      wide
      className="settings-form-dialog form-dialog"
      pending={pending}
      onClose={onClose}
      onSubmit={() => void submit()}
      submit={(shortcut) => (
        <SubmitButton compact pending={pending} pendingLabel="Saving…">
          Save fields
          {shortcut}
        </SubmitButton>
      )}
    >
      <FieldList
        fields={fields}
        problems={problems}
        disabled={pending}
        least={0}
        onFixed={(key) => setProblems(({ [key]: _fixed, ...others }) => others)}
        onChange={setFields}
      />
      {error ? <FormNotice title="The fields were not saved" error={error} text={appErrorText(error.details)} /> : null}
    </SaleDialog>
  );
}
