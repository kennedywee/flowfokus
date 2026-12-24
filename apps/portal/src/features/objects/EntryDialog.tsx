import { useState } from "react";
import { formProblems, toFormValues, type Schemas } from "@flowfokus/api";
import { FormNotice } from "../../components/FormNotice";
import { useToast } from "../../components/Toast";
import { SubmitButton } from "../../components/ui";
import { useAction } from "../../lib/hooks";
import { useOrganization } from "../../lib/organization";
import type { Result } from "../../lib/result";
import { archiveEntry, saveEntry } from "../../lib/staff.functions";
import { FormFields } from "../forms/FormFields";
import { SaleDialog } from "../sales/SaleDialogs";
import { ArchiveButton } from "./ArchiveButton";
import { entryDraft, presetValues, showsEveryProblem } from "./facts";

type EntryInput = Parameters<typeof saveEntry>[0]["data"];

export function EntryDialog({
  object,
  entry,
  editable,
  preset = {},
  values,
  onClose,
  onSaved,
  onDone,
}: {
  object: Pick<Schemas["ObjectDefinition"], "id" | "name" | "fields">;
  entry: Schemas["ObjectEntry"] | undefined;
  editable: boolean;
  preset?: Schemas["ObjectEntry"]["references"];
  values?: Schemas["FormValues"];
  onClose: () => void;
  onSaved: () => Promise<void>;
  onDone?: () => void;
}) {
  const { slug } = useOrganization();
  const toast = useToast();
  // WHY: The dialog stays open until the list is fresh, so no one can open the entry with its old values.
  async function thenRefresh<T>(sent: Promise<Result<T>>) {
    const result = await sent;
    if (result.ok || result.error.code === "version_conflict") await onSaved();
    return result;
  }
  const save = useAction((input: EntryInput) => thenRefresh(saveEntry({ data: input })));
  const [draft, setDraft] = useState(() => entryDraft(object.fields, entry?.values ?? { ...values, ...presetValues(preset) }));
  const [problems, setProblems] = useState<Record<string, string>>({});

  async function submit() {
    const read = toFormValues(object.fields, draft);
    setProblems(read.problems);
    if (Object.keys(read.problems).length > 0) return;
    const result = await save.run({ slug, id: object.id, ...(entry ? { entryId: entry.id, updatedAt: entry.updated_at } : {}), values: read.values });
    if (!result.ok) {
      setProblems(formProblems(result.error.details));
      return;
    }
    onDone?.();
    toast.show({ tone: "success", title: `${entry ? "Entry saved" : "Entry added"} · ${result.data.display_name}` });
    onClose();
  }

  return (
    <SaleDialog
      title={entry ? entry.display_name : `New ${object.name}`}
      className="settings-form-dialog form-dialog"
      pending={save.pending}
      onClose={onClose}
      onSubmit={() => void (editable && submit())}
      submit={() =>
        editable ? (
          <SubmitButton compact pending={save.pending} pendingLabel="Saving…">
            {entry ? "Save entry" : "Add entry"}
          </SubmitButton>
        ) : null
      }
    >
      <FormFields
        fields={object.fields}
        draft={draft}
        problems={problems}
        disabled={save.pending || !editable}
        references={entry?.references ?? preset}
        onChange={(fieldId, answer) => {
          setProblems(({ [fieldId]: _answered, ...others }) => others);
          setDraft((current) => ({ ...current, [fieldId]: answer }));
        }}
      />
      {save.error && !showsEveryProblem(object.fields, save.error) ? (
        <FormNotice title="The entry was not saved" error={save.error} />
      ) : null}
      {entry && editable ? (
        <ArchiveButton
          name={entry.display_name}
          disabled={save.pending}
          send={() => thenRefresh(archiveEntry({ data: { slug, id: object.id, entryId: entry.id } }))}
          onArchived={onClose}
        />
      ) : null}
    </SaleDialog>
  );
}
