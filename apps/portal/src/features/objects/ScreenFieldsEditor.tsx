import { useRef, useState } from "react";
import { useNavigate, useRouter } from "@tanstack/react-router";
import type { Schemas } from "@flowfokus/api";
import { FormNotice } from "../../components/FormNotice";
import { useToast } from "../../components/Toast";
import { useAction } from "../../lib/hooks";
import { useOrganization } from "../../lib/organization";
import { saveScreenFields } from "../../lib/staff.functions";
import { EditorPage } from "../build/EditorPage";
import { editFields, fieldProblems, fieldsBody } from "../forms/facts";
import { objectErrorText } from "./facts";
import { FieldList } from "./FieldList";
import { SCREENS } from "./screens";

const send = (input: Parameters<typeof saveScreenFields>[0]["data"]) => saveScreenFields({ data: input });

export function ScreenFieldsEditor({ screen, fields: saved, updated_at }: Schemas["ScreenFields"]) {
  const { slug } = useOrganization();
  const toast = useToast();
  const save = useAction(send);
  const navigate = useNavigate();
  const router = useRouter();
  const leaving = useRef(false);
  const [start] = useState(() => editFields(saved));
  const [fields, setFields] = useState(start);
  const [problems, setProblems] = useState<Record<string, string>>({});
  const { name, icon } = SCREENS[screen];

  async function submit() {
    const found = fieldProblems(fields, "Enter a field name");
    setProblems(found);
    if (Object.keys(found).length > 0) return;
    const result = await save.run({ slug, screen, updatedAt: updated_at, fields: fieldsBody(fields) });
    if (!result.ok) return;
    toast.show({ tone: "success", title: `${name} fields saved` });
    leaving.current = true;
    await navigate({ to: "/$org/metaobjects", params: { org: slug } });
    await router.invalidate();
  }

  return (
    <EditorPage
      title={`${name} fields`}
      icon={icon}
      submit="Save fields"
      dirty={JSON.stringify(fields) !== JSON.stringify(start)}
      leaving={leaving}
      pending={save.pending}
      onSubmit={submit}
    >
      <FieldList
        fields={fields}
        problems={problems}
        disabled={save.pending}
        least={0}
        onFixed={(key) => setProblems(({ [key]: _fixed, ...others }) => others)}
        onChange={setFields}
      />
      {save.error ? <FormNotice title="The fields were not saved" error={save.error} text={objectErrorText(save.error.details)} /> : null}
    </EditorPage>
  );
}
