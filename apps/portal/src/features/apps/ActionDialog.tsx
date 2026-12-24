import { useState } from "react";
import { formProblems, toFormValues, type Schemas } from "@flowfokus/api";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { FormNotice } from "../../components/FormNotice";
import { useToast } from "../../components/Toast";
import { SubmitButton } from "../../components/ui";
import { runEntryAction } from "../../lib/app.functions";
import { failureMessage } from "../../lib/format";
import { useAction } from "../../lib/hooks";
import { useDeskLocation, useOrganization } from "../../lib/organization";
import { FormFields } from "../forms/FormFields";
import { entryDraft, showsEveryProblem } from "../objects/facts";
import { SaleDialog } from "../sales/SaleDialogs";
import { askedFields, brokenRuleText } from "./facts";

type ActionInput = Parameters<typeof runEntryAction>[0]["data"];

export function ActionDialog({
  objectId,
  action,
  entry,
  fields,
  onClose,
  onRan,
  onDone,
}: {
  objectId: string;
  action: Schemas["AppAction"];
  entry: Schemas["ObjectEntry"];
  fields: Schemas["FormField"][];
  onClose: () => void;
  onRan: () => Promise<void>;
  onDone?: () => void;
}) {
  const { slug } = useOrganization();
  const location = useDeskLocation();
  const toast = useToast();
  // WHY: The dialog stays open until the list is fresh, so no one can open the entry with its old values.
  const run = useAction(async (input: ActionInput) => {
    const result = await runEntryAction({ data: input });
    if (result.ok) await onRan();
    return result;
  });
  const asked = askedFields(fields, action);
  const [draft, setDraft] = useState(() => entryDraft(asked, entry.values));
  const [problems, setProblems] = useState<Record<string, string>>({});

  async function submit() {
    const read = toFormValues(asked, draft);
    setProblems(read.problems);
    if (Object.keys(read.problems).length > 0) return;
    const result = await run.run({ slug, id: objectId, entryId: entry.id, action: action.id, values: read.values, ...(action.sale && location ? { location_id: location.id } : {}) });
    if (!result.ok) {
      setProblems(formProblems(result.error.details));
      return;
    }
    onDone?.();
    toast.show({ tone: "success", title: `${action.label} · ${result.data.display_name}` });
    onClose();
  }

  function close() {
    if (run.error) void onRan();
    onClose();
  }

  const failure = run.error ? (brokenRuleText(fields, run.error.details) ?? failureMessage(run.error)) : null;
  if (asked.length === 0) {
    return (
      <ConfirmDialog
        open
        title={`${action.label} ${entry.display_name}?`}
        confirmLabel={action.label}
        pending={run.pending}
        onConfirm={() => void submit()}
        onCancel={close}
      >
        {failure ? <p role="alert">{failure}</p> : null}
      </ConfirmDialog>
    );
  }
  return (
    <SaleDialog
      title={`${action.label} ${entry.display_name}`}
      className="settings-form-dialog form-dialog"
      pending={run.pending}
      onClose={close}
      onSubmit={() => void submit()}
      submit={() => (
        <SubmitButton compact pending={run.pending} pendingLabel="Saving…">
          {action.label}
        </SubmitButton>
      )}
    >
      <FormFields
        fields={asked}
        draft={draft}
        problems={problems}
        disabled={run.pending}
        references={entry.references}
        onChange={(fieldId, answer) => {
          setProblems(({ [fieldId]: _answered, ...others }) => others);
          setDraft((current) => ({ ...current, [fieldId]: answer }));
        }}
      />
      {run.error && !showsEveryProblem(asked, run.error) ? (
        <FormNotice title="Nothing changed" error={run.error} text={brokenRuleText(fields, run.error.details)} />
      ) : null}
    </SaleDialog>
  );
}
