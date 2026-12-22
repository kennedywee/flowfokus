import { useState } from "react";
import { formProblems, toFormValues, type Schemas } from "@flowfokus/api";
import { FormNotice } from "../../components/FormNotice";
import { useToast } from "../../components/Toast";
import { SubmitButton } from "../../components/ui";
import { useAction } from "../../lib/hooks";
import { useOrganization } from "../../lib/organization";
import { archiveEntry, saveEntry } from "../../lib/staff.functions";
import { FormFields } from "../forms/FormFields";
import { SaleDialog } from "../sales/SaleDialogs";
import { ArchiveButton } from "./ArchiveButton";
import { entryDraft, presetValues, showsEveryProblem } from "./facts";

const sendEntry = (input: Parameters<typeof saveEntry>[0]["data"]) => saveEntry({ data: input });

export function EntryDialog({
  object,
  entry,
  editable,
  preset = {},
  onClose,
  onSaved,
}: {
  object: Pick<Schemas["ObjectDefinition"], "id" | "name" | "fields">;
  entry: Schemas["ObjectEntry"] | undefined;
  editable: boolean;
  preset?: Schemas["ObjectEntry"]["references"];
  onClose: () => void;
  onSaved: () => void;
}) {
  const { slug } = useOrganization();
  const toast = useToast();
  const save = useAction(sendEntry);
  const [draft, setDraft] = useState(() => entryDraft(object.fields, entry?.values ?? presetValues(preset)));
  const [problems, setProblems] = useState<Record<string, string>>({});

  async function submit() {
    const read = toFormValues(object.fields, draft);
    setProblems(read.problems);
    if (Object.keys(read.problems).length > 0) return;
    const result = await save.run({ slug, id: object.id, ...(entry ? { entryId: entry.id } : {}), values: read.values });
    if (!result.ok) {
      setProblems(formProblems(result.error.details));
      return;
    }
    toast.show({ tone: "success", title: `${entry ? "Entry saved" : "Entry added"} · ${result.data.display_name}` });
    onSaved();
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
          noun="entry"
          name={entry.display_name}
          disabled={save.pending}
          send={() => archiveEntry({ data: { slug, id: object.id, entryId: entry.id } })}
          onArchived={() => {
            onSaved();
            onClose();
          }}
        />
      ) : null}
    </SaleDialog>
  );
}
