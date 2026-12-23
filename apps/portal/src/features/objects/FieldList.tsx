import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { type FieldDraft, newField } from "../forms/facts";
import { moveUp } from "../forms/MoveUp";
import { FieldRow, MAX_FIELDS } from "../forms/FieldRow";

export function FieldList({
  fields,
  problems,
  disabled,
  least = 1,
  onFixed,
  onChange,
}: {
  fields: readonly FieldDraft[];
  problems: Record<string, string>;
  disabled: boolean;
  least?: number;
  onFixed: (key: string) => void;
  onChange: (change: (fields: FieldDraft[]) => FieldDraft[]) => void;
}) {
  return (
    <fieldset className="form-dialog__fields" disabled={disabled}>
      <legend>Fields</legend>
      {fields.map((field, index) => (
        <FieldRow
          key={field.key}
          noun="Field"
          field={field}
          number={index + 1}
          problem={problems[field.key]}
          onChange={(next) => {
            onFixed(field.key);
            onChange((current) => current.map((item) => (item.key === field.key ? { ...item, ...next } : item)));
          }}
          onMoveUp={index > 0 ? () => onChange((current) => moveUp(current, index)) : undefined}
          onRemove={fields.length > least ? () => onChange((current) => current.filter(({ key }) => key !== field.key)) : undefined}
        />
      ))}
      <div>
        <Button
          type="button"
          variant="secondary"
          size="compact"
          disabled={fields.length >= MAX_FIELDS}
          onClick={() => onChange((current) => [...current, newField()])}
        >
          <Icon name="plus" aria-hidden="true" focusable="false" />
          Add field
        </Button>
      </div>
    </fieldset>
  );
}
