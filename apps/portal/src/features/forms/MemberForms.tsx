import { useCallback, useState } from "react";
import { formProblems, toFormValues, type FormDraft, type Schemas } from "@flowfokus/api";
import { Button } from "@/components/ui/button";
import {
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { Field, FieldLabel } from "@/components/ui/field";
import { Icon } from "@/components/ui/icon";
import { Select } from "@/components/ui/select";
import { FormNotice } from "../../components/FormNotice";
import { useToast } from "../../components/Toast";
import { SubmitButton } from "../../components/ui";
import { failureMessage, formatWhen } from "../../lib/format";
import { useAction, useLoaded } from "../../lib/hooks";
import { useCan, useOrganization } from "../../lib/organization";
import { listFormRecords, listForms, saveFormRecord } from "../../lib/staff.functions";
import { Empty, Section } from "../members/Section";
import { SaleDialog } from "../sales/SaleDialogs";
import { answerText } from "./facts";
import { FormFields } from "./FormFields";

const sendRecord = (input: Parameters<typeof saveFormRecord>[0]["data"]) => saveFormRecord({ data: input });

export function MemberForms({ memberId }: { memberId: string }) {
  const { features } = useOrganization();
  return features.includes("forms") ? <FormRecords memberId={memberId} /> : null;
}

function FormRecords({ memberId }: { memberId: string }) {
  const { slug } = useOrganization();
  const canRecord = useCan()("members:create");
  const load = useCallback(async () => {
    const [records, forms] = await Promise.all([
      listFormRecords({ data: { slug, id: memberId } }),
      listForms({ data: { slug } }),
    ]);
    if (!records.ok) return records;
    if (!forms.ok) return forms;
    return { ok: true, data: { records: records.data, forms: forms.data } } as const;
  }, [slug, memberId]);
  const { data, reload, loaderRef } = useLoaded(load);
  const [adding, setAdding] = useState(false);
  const loaded = data?.ok ? data.data : null;
  if (loaded && loaded.records.length === 0 && loaded.forms.length === 0) return null;

  return (
    <div ref={loaderRef}>
      <Section
        id="forms"
        title="Forms"
        action={
          canRecord && loaded?.forms.length ? (
            <Button type="button" variant="ghost" size="compact" onClick={() => setAdding(true)}>
              Fill in a form
            </Button>
          ) : null
        }
      >
        {data === null ? <Empty>Loading forms…</Empty> : null}
        {data && !data.ok ? <Empty>The forms did not load. {failureMessage(data.error)}</Empty> : null}
        {loaded && loaded.records.length === 0 ? <Empty>No forms filled in yet.</Empty> : null}
        {loaded?.records.map((record) => <RecordRow key={record.id} record={record} />)}
      </Section>
      {adding && loaded ? (
        <RecordDialog memberId={memberId} forms={loaded.forms} onClose={() => setAdding(false)} onChanged={() => void reload()} />
      ) : null}
    </div>
  );
}

const formatDay = (day: string) =>
  new Intl.DateTimeFormat("en-MY", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" }).format(
    new Date(`${day}T00:00:00Z`),
  );

function RecordRow({ record }: { record: Schemas["FormRecord"] }) {
  const { timezone } = useOrganization();
  const about = record.session
    ? `${record.session.program_name}, ${formatWhen(record.session.starts_at, timezone)}`
    : record.recorded_by
      ? `Recorded by ${record.recorded_by}`
      : null;
  return (
    <Collapsible className="form-record">
      <CollapsibleTrigger className="form-record__head">
        <Icon name="chevronRight" size={12} aria-hidden="true" focusable="false" />
        <span className="form-record__name">{record.name}</span>
        {about ? <span className="form-record__about">{about}</span> : null}
        <time dateTime={record.recorded_at}>{formatWhen(record.recorded_at, timezone)}</time>
      </CollapsibleTrigger>
      <CollapsiblePanel>
        <dl className="form-record__answers">
          {record.fields.map((field) => (
            <div key={field.id}>
              <dt>{field.label}</dt>
              <dd>{answerText(record.values[field.id], formatDay, field.kind)}</dd>
            </div>
          ))}
        </dl>
        {record.body ? <p className="form-record__body">{record.body}</p> : null}
      </CollapsiblePanel>
    </Collapsible>
  );
}

function RecordDialog({
  memberId,
  forms,
  onClose,
  onChanged,
}: {
  memberId: string;
  forms: Schemas["Form"][];
  onClose: () => void;
  onChanged: () => void;
}) {
  const { slug } = useOrganization();
  const toast = useToast();
  const save = useAction(sendRecord);
  const [formId, setFormId] = useState(forms[0]?.id);
  const [draft, setDraft] = useState<FormDraft>({});
  const [problems, setProblems] = useState<Record<string, string>>({});
  const form = forms.find(({ id }) => id === formId);
  if (!form) return null;

  async function submit(chosen: Schemas["Form"]) {
    const read = toFormValues(chosen.fields, draft);
    setProblems(read.problems);
    if (Object.keys(read.problems).length > 0) return;
    const result = await save.run({ slug, id: memberId, form_id: chosen.id, version: chosen.version, values: read.values });
    if (!result.ok) {
      setProblems(formProblems(result.error.details));
      if (result.error.code === "answers_invalid" && !result.error.details) {
        setDraft({});
        onChanged();
      }
      return;
    }
    toast.show({ tone: "success", title: `Form saved · ${chosen.name}` });
    onChanged();
    onClose();
  }

  return (
    <SaleDialog
      title="Fill in a form"
      className="settings-form-dialog form-dialog"
      pending={save.pending}
      onClose={onClose}
      onSubmit={() => void submit(form)}
      submit={() => (
        <SubmitButton compact pending={save.pending} pendingLabel="Saving…">
          Save
        </SubmitButton>
      )}
    >
      <Field>
        <FieldLabel htmlFor="record-form">Form</FieldLabel>
        <Select
          id="record-form"
          className="settings-select"
          value={form.id}
          options={forms.map(({ id, name }) => ({ value: id, label: name }))}
          disabled={save.pending}
          onValueChange={(id) => {
            setFormId(id);
            setDraft({});
            setProblems({});
          }}
        />
      </Field>
      {form.body ? <p className="form-record__body">{form.body}</p> : null}
      <FormFields
        fields={form.fields}
        draft={draft}
        problems={problems}
        disabled={save.pending}
        onChange={(fieldId, answer) => {
          setProblems(({ [fieldId]: _answered, ...others }) => others);
          setDraft((current) => ({ ...current, [fieldId]: answer }));
        }}
      />
      {save.error && !(save.error.code === "answers_invalid" && save.error.details) ? (
        <FormNotice title="The form was not saved" error={save.error} />
      ) : null}
    </SaleDialog>
  );
}
