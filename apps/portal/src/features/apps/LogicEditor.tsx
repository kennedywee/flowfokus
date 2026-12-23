import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field";
import { Icon } from "@/components/ui/icon";
import { MultiSelect, Select } from "@/components/ui/select";
import { choices, keyOf } from "../forms/FieldRow";
import { FACT_LABEL } from "./code";
import type { ObjectEdit } from "./facts";
import {
  type ActionEdit,
  chooseSets,
  conditionOptions,
  filterOptions,
  newAction,
  newRule,
  RULE_LABEL,
  type RuleEdit,
  ruleFields,
  shownSets,
} from "./logic";
import { AddButton } from "./ObjectsEditor";
import { fieldOptions, nameOf, Title } from "./PagesEditor";

export const MAX_PER_OBJECT = 10;

export interface EditorProps {
  objects: ObjectEdit[];
  problems: Record<string, string>;
  onChange: (objects: ObjectEdit[]) => void;
}

export function ObjectCards({ objects, children }: { objects: ObjectEdit[]; children: (object: ObjectEdit) => ReactNode }) {
  return objects.map((object, index) => (
    <section key={object.type} className="app-card" aria-label={nameOf(object, index)}>
      <h3 className="app-card__title">{nameOf(object, index)}</h3>
      {children(object)}
    </section>
  ));
}

export function RulesEditor({ objects, problems, onChange }: EditorProps) {
  const put = (type: string, rules: RuleEdit[]) => onChange(objects.map((object) => (object.type === type ? { ...object, rules } : object)));
  return (
    <ObjectCards objects={objects}>
      {(object) => (
        <>
          {object.rules.map((rule, index) => (
            <RuleRow
              key={rule.key}
              object={object}
              rule={rule}
              name={`rule ${index + 1}`}
              problem={problems[rule.key]}
              onChange={(next) => put(object.type, object.rules.map((item) => (item.key === rule.key ? { ...item, ...next } : item)))}
              onRemove={() => put(object.type, object.rules.filter(({ key }) => key !== rule.key))}
            />
          ))}
          <AddButton disabled={object.rules.length >= MAX_PER_OBJECT} onClick={() => put(object.type, [...object.rules, newRule(object)])}>
            Add rule
          </AddButton>
        </>
      )}
    </ObjectCards>
  );
}

function RuleRow({
  object,
  rule,
  name,
  problem,
  onChange,
  onRemove,
}: {
  object: ObjectEdit;
  rule: RuleEdit;
  name: string;
  problem: string | undefined;
  onChange: (next: Partial<RuleEdit>) => void;
  onRemove: () => void;
}) {
  const errorId = `rule-${rule.key}-error`;
  const invalid = problem ? { "aria-invalid": true, "aria-describedby": errorId } : {};
  return (
    <div className="app-rule" role="group" aria-label={name.charAt(0).toUpperCase() + name.slice(1)}>
      <Select
        className="settings-select"
        aria-label={`Field of ${name}`}
        value={rule.field}
        options={fieldOptions({ ...object, fields: ruleFields(object, rule.kind) })}
        placeholder="Field"
        onValueChange={(field) => onChange({ field })}
        {...invalid}
      />
      <Select
        className="settings-select"
        aria-label={`Kind of ${name}`}
        value={rule.kind}
        options={choices(RULE_LABEL)}
        searchable={false}
        onValueChange={(value) => onChange({ kind: keyOf(RULE_LABEL, value) ?? rule.kind })}
      />
      <Button type="button" variant="ghost" size="compact" className="button--icon" aria-label={`Remove ${name}`} onClick={onRemove}>
        <Icon name="close" aria-hidden="true" focusable="false" />
      </Button>
      {rule.kind === "needed_when" ? (
        <Select
          className="settings-select app-rule__when"
          aria-label={`Condition of ${name}`}
          value={rule.when}
          options={conditionOptions(object)}
          placeholder="Condition"
          onValueChange={(when) => onChange({ when })}
          {...invalid}
        />
      ) : null}
      <FieldError id={errorId} className="app-rule__error">
        {problem}
      </FieldError>
    </div>
  );
}

export function ActionsEditor({ objects, problems, hasCode, onChange }: EditorProps & { hasCode: boolean }) {
  const put = (type: string, actions: ActionEdit[]) =>
    onChange(objects.map((object) => (object.type === type ? { ...object, actions } : object)));
  return (
    <ObjectCards objects={objects}>
      {(object) => (
        <>
          {object.actions.map((action, index) => (
            <ActionRow
              key={action.key}
              hasCode={hasCode}
              object={object}
              action={action}
              name={`action ${index + 1}`}
              problem={problems[action.key]}
              onChange={(next) => put(object.type, object.actions.map((item) => (item.key === action.key ? { ...item, ...next } : item)))}
              onRemove={() => put(object.type, object.actions.filter(({ key }) => key !== action.key))}
            />
          ))}
          <AddButton disabled={object.actions.length >= MAX_PER_OBJECT} onClick={() => put(object.type, [...object.actions, newAction()])}>
            Add action
          </AddButton>
        </>
      )}
    </ObjectCards>
  );
}

function ActionRow({
  object,
  action,
  name,
  problem,
  hasCode,
  onChange,
  onRemove,
}: {
  hasCode: boolean;
  object: ObjectEdit;
  action: ActionEdit;
  name: string;
  problem: string | undefined;
  onChange: (next: Partial<ActionEdit>) => void;
  onRemove: () => void;
}) {
  return (
    <div className="app-use" role="group" aria-label={name.charAt(0).toUpperCase() + name.slice(1)}>
      <Title
        id={action.key}
        name={name}
        value={action.label}
        placeholder="Name"
        maxLength={40}
        problem={problem}
        onChange={(label) => onChange({ label })}
        onRemove={onRemove}
      />
      <Part label="Offered on">
        <Select
          className="settings-select"
          aria-label={`Entries that offer ${name}`}
          value={action.when}
          options={filterOptions(object)}
          placeholder="Entries"
          onValueChange={(when) => onChange({ when })}
        />
      </Part>
      <Part label="Asks for">
        <MultiSelect
          className="settings-select"
          aria-label={`Fields ${name} asks for`}
          values={action.asks}
          options={fieldOptions(object)}
          placeholder="Nothing"
          onValuesChange={(asks) => onChange({ asks })}
        />
      </Part>
      <Part label="Sets">
        <MultiSelect
          className="settings-select"
          aria-label={`Values ${name} sets`}
          values={action.sets}
          options={shownSets(object, action.sets)}
          placeholder="Nothing"
          onValuesChange={(sets) => onChange({ sets: chooseSets(action.sets, sets) })}
        />
      </Part>
      {hasCode ? (
        <Part label="Code sets">
          <MultiSelect
            className="settings-select"
            aria-label={`Fields the code of ${name} sets`}
            values={action.codeSets}
            options={fieldOptions(object)}
            placeholder="Nothing"
            onValuesChange={(codeSets) => onChange({ codeSets })}
          />
        </Part>
      ) : null}
      {action.codeSets.length > 0 ? (
        <Part label="Code reads">
          <MultiSelect
            className="settings-select"
            aria-label={`Records the code of ${name} reads`}
            values={action.codeReads}
            options={choices(FACT_LABEL)}
            placeholder="Only the entry"
            onValuesChange={(facts) => onChange({ codeReads: facts.flatMap((fact) => keyOf(FACT_LABEL, fact) ?? []) })}
          />
        </Part>
      ) : null}
    </div>
  );
}

export function Part({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="app-use__part">
      <span aria-hidden="true">{label}</span>
      {children}
    </div>
  );
}
