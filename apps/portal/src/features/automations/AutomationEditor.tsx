import { useRef, useState } from "react";
import { useNavigate, useRouter } from "@tanstack/react-router";
import type { Schemas } from "@flowfokus/api";
import { Dot } from "@/components/parts/marks";
import { Button } from "@/components/ui/button";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { FormNotice } from "../../components/FormNotice";
import { useToast } from "../../components/Toast";
import { archiveAutomation, publishAutomation, saveAutomationDraft, switchAutomation } from "../../lib/automation.functions";
import { useAction } from "../../lib/hooks";
import { useCan, useOrganization } from "../../lib/organization";
import type { Result } from "../../lib/result";
import { ArchiveMenu } from "../build/ArchiveMenu";
import { EditorPage } from "../build/EditorPage";
import { Canvas } from "./Canvas";
import { addStep, changeNode, type Graph, newStep, removeStep, triggerOf } from "./graph";
import type { Choices } from "./load";
import { RunHistory } from "./RunHistory";
import { StepDialog } from "./StepDialog";

type Detail = Schemas["AutomationDetail"];

const sendDraft = (data: Parameters<typeof saveAutomationDraft>[0]["data"]) => saveAutomationDraft({ data });
const sendPublish = (data: Parameters<typeof publishAutomation>[0]["data"]) => publishAutomation({ data });
const sendSwitch = (data: Parameters<typeof switchAutomation>[0]["data"]) => switchAutomation({ data });

const EMPTY: Graph = { nodes: [{ id: "trigger", kind: "trigger", settings: { type: "member.created" } }], edges: [] };
const editOf = ({ automation, draft, live }: Detail) => ({ name: automation.name, graph: draft ?? live ?? EMPTY });

function problemsByNode({ problems }: Detail): Map<string, string[]> {
  const found = new Map<string, string[]>();
  for (const { node_id: id, message } of problems) found.set(id, [...(found.get(id) ?? []), message]);
  return found;
}

export function AutomationEditor({ opened, runs, choices }: { opened: Detail; runs: Result<Schemas["AutomationRun"][]>; choices: Choices }) {
  const { slug } = useOrganization();
  const can = useCan();
  const navigate = useNavigate();
  const router = useRouter();
  const toast = useToast();
  const leaving = useRef(false);
  const saving = useAction(sendDraft);
  const publishing = useAction(sendPublish);
  const switching = useAction(sendSwitch);
  const [detail, setDetail] = useState(opened);
  const [edit, setEdit] = useState(() => editOf(opened));
  const [checked, setChecked] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const { automation } = detail;
  const { id, enabled, published } = automation;
  const pending = saving.pending || publishing.pending || switching.pending;
  const dirty = JSON.stringify(edit) !== JSON.stringify(editOf(detail));
  const problems = checked && !dirty ? problemsByNode(detail) : new Map<string, string[]>();
  const node = edit.graph.nodes.find((candidate) => candidate.id === openId);
  const nameError = edit.name.trim() ? undefined : "Enter a name.";
  const error = saving.error ?? publishing.error ?? switching.error;
  const setGraph = (graph: Graph) => setEdit((current) => ({ ...current, graph }));

  async function save(): Promise<Detail | null> {
    if (nameError) {
      document.getElementById("automation-name")?.focus();
      return null;
    }
    const result = await saving.run({ slug, id, revision: automation.revision, name: edit.name.trim(), graph: edit.graph });
    if (!result.ok) return null;
    setDetail(result.data);
    setEdit(editOf(result.data));
    return result.data;
  }

  async function submit() {
    const saved = await save();
    if (!saved) return;
    toast.show({ tone: "success", title: `Draft saved · ${saved.automation.name}` });
    await router.invalidate();
  }

  async function publish() {
    const ready = dirty ? await save() : detail;
    if (!ready) return;
    setChecked(true);
    if (ready.problems.length) return;
    const result = await publishing.run({ slug, id, revision: ready.automation.revision });
    if (!result.ok) return;
    setDetail(result.data);
    setEdit(editOf(result.data));
    setChecked(false);
    toast.show({ tone: "success", title: `Published · ${result.data.automation.name}` });
    await router.invalidate();
  }

  async function turn(on: boolean) {
    const result = await switching.run({ slug, id, revision: automation.revision, enabled: on });
    if (!result.ok) return;
    setDetail(result.data);
    toast.show({ tone: "success", title: `Turned ${on ? "on" : "off"} · ${automation.name}` });
    await router.invalidate();
  }

  async function leave() {
    leaving.current = true;
    await navigate({ to: "/$org/automations", params: { org: slug }, replace: true });
    await router.invalidate();
  }

  return (
    <EditorPage
      title={automation.name}
      icon="activity"
      wide
      submit="Save draft"
      dirty={dirty}
      leaving={leaving}
      pending={pending}
      onSubmit={submit}
      actions={
        <>
          <Button type="button" variant="secondary" size="compact" disabled={pending || (!dirty && !detail.draft)} onClick={() => void publish()}>
            Publish
          </Button>
          {published ? (
            <Button type="button" variant="secondary" size="compact" disabled={pending} onClick={() => void turn(!enabled)}>
              {enabled ? "Turn off" : "Turn on"}
            </Button>
          ) : null}
          <ArchiveMenu
            noun="automation"
            name={automation.name}
            send={() => archiveAutomation({ data: { slug, id, revision: automation.revision } })}
            onArchived={() => void leave()}
          />
        </>
      }
    >
      {error ? <FormNotice title="The automation was not changed" error={error} /> : null}
      {problems.size ? (
        <p className="field__error" role="alert">
          Finish the marked steps, then publish.
        </p>
      ) : null}
      <div className="flow-head">
        <Field>
          <FieldLabel htmlFor="automation-name">Name</FieldLabel>
          <Input
            id="automation-name"
            className="settings-input"
            value={edit.name}
            maxLength={100}
            disabled={pending}
            aria-invalid={nameError ? true : undefined}
            aria-describedby={nameError ? "automation-name-error" : undefined}
            onChange={(event) => setEdit((current) => ({ ...current, name: event.target.value }))}
          />
          <FieldError id="automation-name-error">{nameError}</FieldError>
        </Field>
        <span className="products-status" role="status">
          <Dot tone={enabled ? "good" : published ? "neutral" : "warning"} />
          {enabled ? "On" : published ? "Off" : "Draft"}
          {published && (detail.draft || dirty) ? " · Draft changes" : ""}
        </span>
      </div>
      <Canvas
        graph={edit.graph}
        objects={choices.objects}
        problems={problems}
        disabled={pending}
        onOpen={setOpenId}
        onAdd={(spot, kind) => {
          const step = newStep(kind, triggerOf(edit.graph));
          setGraph(addStep(edit.graph, spot, step));
          setOpenId(step.id);
        }}
      />
      {can("members:read") ? <RunHistory runs={runs} /> : null}
      {node ? (
        <StepDialog
          key={node.id}
          graph={edit.graph}
          node={node}
          choices={choices}
          problems={problems.get(node.id) ?? []}
          onChange={(next) => setGraph(changeNode(edit.graph, next))}
          onRemove={() => {
            setOpenId(null);
            setGraph(removeStep(edit.graph, node.id));
          }}
          onClose={() => setOpenId(null)}
        />
      ) : null}
    </EditorPage>
  );
}
