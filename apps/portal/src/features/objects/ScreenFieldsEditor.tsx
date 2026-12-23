import { useRef, useState } from "react";
import { useNavigate, useRouter } from "@tanstack/react-router";
import type { Schemas } from "@flowfokus/api";
import { CellStack } from "@/components/parts/ListTable";
import { FormNotice } from "../../components/FormNotice";
import { useToast } from "../../components/Toast";
import { useAction } from "../../lib/hooks";
import { useOrganization } from "../../lib/organization";
import { saveScreenFields } from "../../lib/staff.functions";
import { EditorPage } from "../build/EditorPage";
import { editFields, fieldProblems, fieldsBody } from "../forms/facts";
import { MoveUp, moveUp } from "../forms/MoveUp";
import { objectErrorText } from "./facts";
import { FieldList } from "./FieldList";
import { SCREENS } from "./screens";

const send = (input: Parameters<typeof saveScreenFields>[0]["data"]) => saveScreenFields({ data: input });

export function ScreenFieldsEditor({ screen, ...loaded }: Schemas["ScreenFields"]) {
  const { slug, features } = useOrganization();
  const toast = useToast();
  const save = useAction(send);
  const navigate = useNavigate();
  const router = useRouter();
  const leaving = useRef(false);
  const [start] = useState(() => ({ fields: editFields(loaded.fields), sections: loaded.sections, updatedAt: loaded.updated_at }));
  const [fields, setFields] = useState(start.fields);
  const [sections, setSections] = useState(start.sections);
  const [problems, setProblems] = useState<Record<string, string>>({});
  const { name, icon } = SCREENS[screen];

  async function submit() {
    const found = fieldProblems(fields, "Enter a field name");
    setProblems(found);
    if (Object.keys(found).length > 0) return;
    const order = sections === start.sections ? {} : { sectionOrder: sections.map(({ key }) => key) };
    const result = await save.run({ slug, screen, updatedAt: start.updatedAt, fields: fieldsBody(fields), ...order });
    if (!result.ok) return;
    toast.show({ tone: "success", title: `${name} page saved` });
    leaving.current = true;
    await navigate({ to: "/$org/metaobjects", params: { org: slug } });
    await router.invalidate();
  }

  return (
    <EditorPage
      title={`${name} page`}
      icon={icon}
      submit="Save page"
      dirty={JSON.stringify([fields, sections]) !== JSON.stringify([start.fields, start.sections])}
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
      {sections.length && features.includes("apps") ? (
        <fieldset className="form-dialog__fields" disabled={save.pending}>
          <legend>App sections</legend>
          {sections.map(({ key, title, app_name }, index) => (
            <div key={key} className="section-order">
              <CellStack title={title} sub={app_name} />
              <MoveUp name={`${title}, ${index + 1} of ${sections.length},`} onMove={index > 0 ? () => setSections((current) => moveUp(current, index)) : undefined} />
            </div>
          ))}
        </fieldset>
      ) : null}
      {save.error ? <FormNotice title="The page was not saved" error={save.error} text={objectErrorText(save.error.details)} /> : null}
    </EditorPage>
  );
}
