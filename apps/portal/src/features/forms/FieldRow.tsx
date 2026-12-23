import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { FieldError } from "@/components/ui/field";
import { Icon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { MoveUp } from "./MoveUp";
import { FIELD_KIND_LABEL, type FieldDraft, hasOptions, REFERENCE_LABEL } from "./facts";

export const MAX_FIELDS = 20;
export const choices = <K extends string>(labels: Record<K, string>) =>
  (Object.keys(labels) as K[]).map((value) => ({ value, label: labels[value] }));
export const keyOf = <K extends string>(labels: Record<K, string>, value: string) =>
  (Object.keys(labels) as K[]).find((key) => key === value);

const TYPES = { ...FIELD_KIND_LABEL, ...REFERENCE_LABEL };

function typeChange(value: string): Partial<FieldDraft> {
  const target = keyOf(REFERENCE_LABEL, value);
  return target ? { kind: "reference", reference_target: target } : { kind: keyOf(FIELD_KIND_LABEL, value), reference_target: undefined };
}

export function FieldRow({
  id: ownId,
  noun,
  field,
  number,
  problem,
  onChange,
  onRemove,
  onMoveUp,
}: {
  id?: string;
  noun: "Question" | "Field";
  field: FieldDraft;
  number: number;
  problem: string | undefined;
  onChange: (next: Partial<FieldDraft>) => void;
  onRemove: (() => void) | undefined;
  onMoveUp?: (() => void) | undefined;
}) {
  const id = ownId ?? `question-${field.key}`;
  const named = `${noun.toLowerCase()} ${number}`;
  const invalid = problem ? { "aria-invalid": true, "aria-describedby": `${id}-error` } : {};
  return (
    <div className="form-question" data-noun={noun} role="group" aria-label={`${noun} ${number}`}>
      <Input
        id={id}
        className="settings-input form-question__label"
        aria-label={`${noun} ${number}`}
        placeholder={`${noun} ${number}`}
        maxLength={200}
        value={field.label}
        {...invalid}
        onChange={(event) => onChange({ label: event.target.value })}
      />
      <Select
        className="settings-select"
        aria-label={noun === "Question" ? `Answer to ${named}` : `Type of ${named}`}
        value={field.reference_target ?? field.kind}
        options={noun === "Question" ? choices(FIELD_KIND_LABEL) : choices(TYPES)}
        searchable={false}
        disabled={field.id !== undefined}
        onValueChange={(value) => onChange(typeChange(value))}
      />
      <label className="form-question__toggle">
        <Checkbox checked={field.required} onCheckedChange={(next) => onChange({ required: next === true })} />
        Required
      </label>
      {noun === "Question" ? (
        <label className="form-question__toggle">
          <Checkbox checked={field.highlight} onCheckedChange={(next) => onChange({ highlight: next === true })} />
          Show on roster
        </label>
      ) : null}
      {noun === "Field" ? <MoveUp name={named} onMove={onMoveUp} /> : null}
      <Button
        type="button"
        variant="ghost"
        size="compact"
        className="button--icon"
        aria-label={`Remove ${named}`}
        disabled={!onRemove}
        onClick={onRemove}
      >
        <Icon name="close" aria-hidden="true" focusable="false" />
      </Button>
      {hasOptions(field.kind) ? (
        <Textarea
          className="settings-input form-question__options"
          rows={3}
          aria-label={`Options for ${named}, one per line`}
          placeholder="One option per line"
          value={field.options}
          onChange={(event) => onChange({ options: event.target.value })}
        />
      ) : null}
      <FieldError id={`${id}-error`} className="form-question__error">
        {problem}
      </FieldError>
    </div>
  );
}
