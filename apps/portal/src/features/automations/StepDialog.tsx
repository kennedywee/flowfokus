import { useRef, useState } from "react";
import type { Schemas } from "@flowfokus/api";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogTitle, useRestoreFocus } from "@/components/ui/dialog";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { MultiSelect, Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { useOrganization } from "../../lib/organization";
import { fillChoice, fillOptions, firstFills, pickOptions, readFill, TYPED, writeFill } from "../apps/automations";
import { editFields } from "../forms/facts";
import { choices as options, keyOf } from "../forms/FieldRow";
import {
  CHECK_LABEL,
  type Graph,
  lostSteps,
  newTrigger,
  type Node,
  readDays,
  sampleText,
  STEP_LABEL,
  textOptions,
  type Trigger,
  TRIGGER_LABEL,
  triggerOf,
} from "./graph";
import type { Choices } from "./load";

const CATEGORY_LABEL = { service: "Service", marketing: "Marketing" } as const;

type Change = (next: Node) => void;

export function StepDialog({
  graph,
  node,
  choices,
  problems,
  onChange,
  onRemove,
  onClose,
}: {
  graph: Graph;
  node: Node;
  choices: Choices;
  problems: readonly string[];
  onChange: Change;
  onRemove: () => void;
  onClose: () => void;
}) {
  const restoreFocus = useRestoreFocus();
  const [asking, setAsking] = useState(false);
  const trigger = triggerOf(graph);
  const lost = node.kind === "condition" ? lostSteps(graph, node.id) : 0;
  const title = node.kind === "trigger" ? "When this starts" : STEP_LABEL[node.kind];
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent ref={restoreFocus} className="form-dialog flow-step">
        <DialogBody>
          <DialogTitle>{title}</DialogTitle>
          {problems.length ? <FieldError>{problems.join(" ")}</FieldError> : null}
          <Settings node={node} trigger={trigger} choices={choices} onChange={onChange} />
        </DialogBody>
        <DialogFooter>
          {node.kind === "trigger" ? null : (
            <Button type="button" variant="ghost" onClick={() => (lost ? setAsking(true) : onRemove())}>
              Remove
            </Button>
          )}
          <Button type="button" onClick={onClose}>
            Done
          </Button>
        </DialogFooter>
        <ConfirmDialog
          open={asking}
          tone="critical"
          title={`Remove this check and the ${lost === 1 ? "step" : `${lost} steps`} under No?`}
          confirmLabel="Remove"
          onConfirm={onRemove}
          onCancel={() => setAsking(false)}
        />
      </DialogContent>
    </Dialog>
  );
}

function Settings({ node, trigger, choices, onChange }: { node: Node; trigger: Trigger; choices: Choices; onChange: Change }) {
  switch (node.kind) {
    case "trigger":
      return <TriggerSettings trigger={trigger} choices={choices} onChange={(settings) => onChange({ ...node, settings })} />;
    case "condition":
      return (
        <Field>
          <FieldLabel htmlFor="step-check">Question</FieldLabel>
          <Select
            id="step-check"
            className="settings-select"
            value={node.settings.check}
            options={options(CHECK_LABEL).filter(({ value }) => value === "has_booking" || trigger.type === "membership.ending")}
            onValueChange={(value) => onChange({ ...node, settings: { check: keyOf(CHECK_LABEL, value) ?? node.settings.check } })}
          />
        </Field>
      );
    case "wait":
      return (
        <Field>
          <FieldLabel htmlFor="step-days">Days</FieldLabel>
          <DaysInput days={node.settings.days} min={1} max={365} onChange={(days) => onChange({ ...node, settings: { days } })} />
        </Field>
      );
    case "send_email":
      return <EmailSettings settings={node.settings} trigger={trigger} onChange={(settings) => onChange({ ...node, settings })} />;
    case "add_entry":
      return <EntrySettings settings={node.settings} trigger={trigger} objects={choices.objects} missing={choices.problems.objects} onChange={(settings) => onChange({ ...node, settings })} />;
  }
}

function DaysInput({ days, min, max, onChange }: { days: number; min: number; max: number; onChange: (days: number) => void }) {
  const [text, setText] = useState(String(days));
  return (
    <Input
      id="step-days"
      type="number"
      min={min}
      max={max}
      value={text}
      aria-invalid={readDays(text, min, max) === null ? true : undefined}
      onChange={(event) => {
        setText(event.target.value);
        const next = readDays(event.target.value, min, max);
        if (next !== null) onChange(next);
      }}
      onBlur={() => setText(String(days))}
    />
  );
}

function TriggerSettings({ trigger, choices, onChange }: { trigger: Trigger; choices: Choices; onChange: (next: Trigger) => void }) {
  return (
    <>
      <Field>
        <FieldLabel htmlFor="step-trigger">Start</FieldLabel>
        <Select
          id="step-trigger"
          className="settings-select"
          value={trigger.type}
          options={options(TRIGGER_LABEL)}
          searchable={false}
          onValueChange={(value) => {
            const type = keyOf(TRIGGER_LABEL, value);
            if (type && type !== trigger.type) onChange(newTrigger(type, trigger));
          }}
        />
      </Field>
      {"time" in trigger ? (
        <div className="form-dialog__pair" key={trigger.type}>
          {"days" in trigger ? (
            <Field>
              <FieldLabel htmlFor="step-days">Days before</FieldLabel>
              <DaysInput days={trigger.days} min={0} max={60} onChange={(days) => onChange({ ...trigger, days })} />
            </Field>
          ) : null}
          <Field>
            <FieldLabel htmlFor="step-time">Time</FieldLabel>
            <Input
              id="step-time"
              type="time"
              value={trigger.time}
              onChange={(event) => (event.target.value ? onChange({ ...trigger, time: event.target.value }) : undefined)}
            />
          </Field>
        </div>
      ) : null}
      {trigger.type === "membership.ending" ? (
        <Picked
          label="Memberships"
          all="All memberships"
          known={choices.memberships}
          missing={choices.problems.memberships}
          values={trigger.product_ids}
          onChange={(ids) => onChange({ type: trigger.type, days: trigger.days, time: trigger.time, ...(ids.length ? { product_ids: ids } : {}) })}
        />
      ) : null}
      {trigger.type === "session.upcoming" ? (
        <Picked
          label="Programs"
          all="All programs"
          known={choices.programs}
          missing={choices.problems.programs}
          values={trigger.program_ids}
          onChange={(ids) => onChange({ type: trigger.type, days: trigger.days, time: trigger.time, ...(ids.length ? { program_ids: ids } : {}) })}
        />
      ) : null}
    </>
  );
}

function Picked({
  label,
  all,
  known,
  missing,
  values = [],
  onChange,
}: {
  label: string;
  all: string;
  known: Choices["programs"];
  missing: string | undefined;
  values: string[] | undefined;
  onChange: (values: string[]) => void;
}) {
  return (
    <Field>
      <FieldLabel htmlFor="step-picks">{label}</FieldLabel>
      <MultiSelect
        id="step-picks"
        className="settings-select"
        aria-label={label}
        values={values}
        options={pickOptions(known, values, missing ? "Not shown" : "Not found")}
        placeholder={all}
        onValuesChange={(next) => onChange(next.slice(0, 20))}
      />
      <FieldError>{missing}</FieldError>
    </Field>
  );
}

type Email = Schemas["AutomationEmailNode"]["settings"];

function EmailSettings({ settings, trigger, onChange }: { settings: Email; trigger: Trigger; onChange: (next: Email) => void }) {
  const { name } = useOrganization();
  const body = useRef<HTMLTextAreaElement>(null);
  const { category, subject, body: text } = settings;
  const insert = (value: string) => {
    const at = body.current?.selectionStart ?? text.length;
    onChange({ ...settings, body: `${text.slice(0, at)}${value}${text.slice(body.current?.selectionEnd ?? at)}`.slice(0, 5000) });
    body.current?.focus();
  };
  return (
    <>
      <Field>
        <FieldLabel htmlFor="step-category">Kind</FieldLabel>
        <Select
          id="step-category"
          className="settings-select"
          value={category}
          options={options(CATEGORY_LABEL)}
          disabled={trigger.type === "member.birthday"}
          onValueChange={(value) => onChange({ ...settings, category: keyOf(CATEGORY_LABEL, value) ?? category })}
        />
      </Field>
      <Field>
        <FieldLabel htmlFor="step-subject">Subject</FieldLabel>
        <Input id="step-subject" value={subject} maxLength={500} onChange={(event) => onChange({ ...settings, subject: event.target.value })} />
      </Field>
      <Field>
        <FieldLabel htmlFor="step-body">Message</FieldLabel>
        <Textarea ref={body} id="step-body" rows={6} value={text} maxLength={5000} onChange={(event) => onChange({ ...settings, body: event.target.value })} />
        <div className="flow-step__facts" role="group" aria-label="Add to the message">
          {textOptions(trigger).map(({ value, label }) => (
            <Button key={value} type="button" variant="secondary" size="compact" onClick={() => insert(value)}>
              {label}
            </Button>
          ))}
        </div>
      </Field>
      {subject.trim() || text.trim() ? (
        <section className="flow-email" aria-label="Preview">
          <p className="flow-email__subject">{sampleText(subject, name)}</p>
          <p className="flow-email__body">{sampleText(text, name)}</p>
        </section>
      ) : null}
      <p className="flow-step__limit">Email is not connected yet. Nothing is sent.</p>
    </>
  );
}

type EntryStep = Schemas["AutomationEntryNode"]["settings"];

function EntrySettings({
  settings,
  trigger,
  objects,
  missing,
  onChange,
}: {
  settings: EntryStep;
  trigger: Trigger;
  objects: readonly Schemas["ObjectDefinition"][];
  missing: string | undefined;
  onChange: (next: EntryStep) => void;
}) {
  const object = objects.find(({ id }) => id === settings.object_id);
  const fields = editFields(object?.fields ?? []);
  const [fills, setFills] = useState<Record<string, string>>(() => Object.fromEntries(settings.adds.map((fill) => writeFill(fields, fill))));
  const save = (id: string, from: typeof fields, next: Record<string, string>) => {
    setFills(next);
    const adds = from.flatMap((field) => {
      const fill = next[field.key];
      return fill?.startsWith(TYPED) && !fill.slice(TYPED.length).trim() ? [] : readFill(field, fill);
    });
    onChange({ object_id: id, adds: adds.filter((fill) => !("value" in fill) || !Number.isNaN(fill.value)) });
  };
  return (
    <>
      <Field>
        <FieldLabel htmlFor="step-object">Metaobject</FieldLabel>
        <Select
          id="step-object"
          className="settings-select"
          value={settings.object_id ?? ""}
          options={objects.map(({ id, name }) => ({ value: id, label: name }))}
          placeholder={objects.length || missing ? "Choose" : "No metaobjects"}
          onValueChange={(id) => {
            const chosen = editFields(objects.find((candidate) => candidate.id === id)?.fields ?? []);
            save(id, chosen, firstFills({ fields: chosen }, trigger.type));
          }}
        />
        <FieldError>{missing}</FieldError>
      </Field>
      {object
        ? fields.map((field) => {
            const fill = fills[field.key];
            const choice = fillChoice(fill);
            const set = (value: string) => save(object.id, fields, { ...fills, [field.key]: value });
            return (
              <Field key={field.key}>
                <FieldLabel htmlFor={`step-fill-${field.key}`}>{field.label}</FieldLabel>
                <Select
                  id={`step-fill-${field.key}`}
                  className="settings-select"
                  value={choice}
                  options={fillOptions(field, trigger.type)}
                  placeholder="Choose"
                  onValueChange={set}
                />
                {choice === TYPED ? (
                  <Input
                    aria-label={`${field.label} value`}
                    inputMode={field.kind === "number" ? "decimal" : undefined}
                    value={fill?.slice(TYPED.length) ?? ""}
                    maxLength={500}
                    onChange={(event) => set(`${TYPED}${event.target.value}`)}
                  />
                ) : null}
              </Field>
            );
          })
        : null}
    </>
  );
}
