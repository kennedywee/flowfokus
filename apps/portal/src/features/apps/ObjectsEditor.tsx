import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field";
import { Icon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import { newField } from "../forms/facts";
import { FieldRow, MAX_FIELDS } from "../forms/FieldRow";
import { MoveUp, moveUp } from "../forms/MoveUp";
import { fieldProblemKey, newObject, type ObjectEdit } from "./facts";

const MAX_OBJECTS = 10;

export function ObjectsEditor({
  objects,
  problems,
  optional,
  onChange,
}: {
  objects: ObjectEdit[];
  optional: boolean;
  problems: Record<string, string>;
  onChange: (objects: ObjectEdit[]) => void;
}) {
  const put = (type: string, next: Partial<ObjectEdit>) =>
    onChange(objects.map((object) => (object.type === type ? { ...object, ...next } : object)));
  return (
    <>
      {objects.map((object, index) => (
        <EditorCard
          key={object.type}
          id={`object-${object.type}`}
          noun="Object"
          number={index + 1}
          name={object.name}
          problem={problems[object.type]}
          onName={(name) => put(object.type, { name })}
          onRemove={optional || objects.length > 1 ? () => onChange(objects.filter(({ type }) => type !== object.type)) : undefined}
        >
          {object.fields.map((field, position) => (
            <FieldRow
              key={field.key}
              id={`field-${object.type}-${field.key}`}
              noun="Field"
              field={field}
              number={position + 1}
              problem={problems[fieldProblemKey(object.type, field.key)]}
              onChange={(next) => put(object.type, { fields: object.fields.map((item) => (item.key === field.key ? { ...item, ...next } : item)) })}
              onMoveUp={position > 0 ? () => put(object.type, { fields: moveUp(object.fields, position) }) : undefined}
              onRemove={
                object.fields.length > 1
                  ? () => put(object.type, { fields: object.fields.filter(({ key }) => key !== field.key) })
                  : undefined
              }
            />
          ))}
          <AddButton disabled={object.fields.length >= MAX_FIELDS} onClick={() => put(object.type, { fields: [...object.fields, newField()] })}>
            Add field
          </AddButton>
        </EditorCard>
      ))}
      <AddButton disabled={objects.length >= MAX_OBJECTS} onClick={() => onChange([...objects, newObject()])}>
        Add object
      </AddButton>
    </>
  );
}

export function AddButton({ children, disabled = false, onClick }: { children: ReactNode; disabled?: boolean; onClick: () => void }) {
  return (
    <div>
      <Button type="button" variant="secondary" size="compact" disabled={disabled} onClick={onClick}>
        <Icon name="plus" aria-hidden="true" focusable="false" />
        {children}
      </Button>
    </div>
  );
}

export function EditorCard({
  id,
  noun,
  number,
  name,
  problem,
  maxLength = 100,
  onName,
  onMoveUp,
  onRemove,
  children,
}: {
  id: string;
  noun: string;
  number: number;
  name: string;
  problem: string | undefined;
  maxLength?: number;
  onName: (name: string) => void;
  onMoveUp?: (() => void) | undefined;
  onRemove: (() => void) | undefined;
  children: ReactNode;
}) {
  return (
    <section className="app-card" aria-label={`${noun} ${number}`}>
      <div className="app-card__head">
        <Input
          id={id}
          className="settings-input"
          aria-label={`Name of ${noun.toLowerCase()} ${number}`}
          placeholder={`${noun} ${number}`}
          maxLength={maxLength}
          value={name}
          aria-invalid={problem ? true : undefined}
          aria-describedby={problem ? `${id}-error` : undefined}
          onChange={(event) => onName(event.target.value)}
        />
        {noun === "Group" ? <MoveUp name={`${noun.toLowerCase()} ${number}`} onMove={onMoveUp} /> : null}
        <Button
          type="button"
          variant="ghost"
          size="compact"
          className="button--icon"
          aria-label={`Remove ${noun.toLowerCase()} ${number}`}
          disabled={!onRemove}
          onClick={onRemove}
        >
          <Icon name="close" aria-hidden="true" focusable="false" />
        </Button>
      </div>
      <FieldError id={`${id}-error`}>{problem}</FieldError>
      {children}
    </section>
  );
}
