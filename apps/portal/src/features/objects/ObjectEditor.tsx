import { useRef, useState } from "react";
import { useNavigate, useRouter } from "@tanstack/react-router";
import type { Schemas } from "@flowfokus/api";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { FormNotice } from "../../components/FormNotice";
import { useToast } from "../../components/Toast";
import { useAction } from "../../lib/hooks";
import { useOrganization } from "../../lib/organization";
import { saveObject } from "../../lib/staff.functions";
import { useDraftSaved } from "../assistant/useDraftSaved";
import { EditorPage } from "../build/EditorPage";
import { draftObject, editObject, objectBody, objectErrorText, objectProblems } from "./facts";
import { FieldList } from "./FieldList";

const sendObject = (input: Parameters<typeof saveObject>[0]["data"]) => saveObject({ data: input });

export function ObjectEditor({ object, draft }: { object?: Schemas["ObjectDefinition"]; draft?: Schemas["ObjectDefinitionInput"] }) {
  const { slug } = useOrganization();
  const toast = useToast();
  const save = useAction(sendObject);
  const navigate = useNavigate();
  const router = useRouter();
  const draftSaved = useDraftSaved();
  const leaving = useRef(false);
  const [start] = useState(() => (draft ? draftObject(draft) : editObject(object)));
  const [edit, setEdit] = useState(start);
  const [problems, setProblems] = useState<Record<string, string>>({});
  const clearProblem = (key: string) => setProblems(({ [key]: _fixed, ...others }) => others);

  async function submit() {
    const found = objectProblems(edit);
    setProblems(found);
    if (Object.keys(found).length > 0) return;
    const result = await save.run({ slug, ...(object ? { id: object.id } : {}), ...objectBody(edit) });
    if (!result.ok) return;
    draftSaved();
    toast.show({ tone: "success", title: `${object ? "Metaobject saved" : "Metaobject added"} · ${result.data.name}` });
    leaving.current = true;
    await navigate({ to: "/$org/metaobjects/$objectId", params: { org: slug, objectId: result.data.id }, replace: true });
    await router.invalidate();
  }

  return (
    <EditorPage
      title={object ? `Edit ${object.name}` : "New metaobject"}
      icon="display"
      submit={object ? "Save metaobject" : "Add metaobject"}
      dirty={JSON.stringify(edit) !== JSON.stringify(start)}
      leaving={leaving}
      pending={save.pending}
      onSubmit={submit}
    >
      <Field>
        <FieldLabel htmlFor="object-name">Name</FieldLabel>
        <Input
          id="object-name"
          className="settings-input"
          value={edit.name}
          maxLength={100}
          autoFocus={!draft}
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
      <FieldList
        fields={edit.fields}
        problems={problems}
        disabled={save.pending}
        onFixed={clearProblem}
        onChange={(change) => setEdit((current) => ({ ...current, fields: change(current.fields) }))}
      />
      {save.error ? (
        <FormNotice
          title="The metaobject was not saved"
          error={save.error}
          text={objectErrorText(save.error.details)}
        />
      ) : null}
    </EditorPage>
  );
}
