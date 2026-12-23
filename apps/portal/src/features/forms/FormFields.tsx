import type { FormDraft, Schemas } from "@flowfokus/api";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { MultiSelect, Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { ReferenceField } from "./ReferenceField";

type Answer = FormDraft[string];

export function FormFields({
  fields,
  draft,
  problems,
  disabled,
  references = {},
  onChange,
}: {
  fields: Schemas["FormField"][];
  draft: FormDraft;
  problems: Record<string, string>;
  disabled: boolean;
  references?: Schemas["ObjectEntry"]["references"];
  onChange: (fieldId: string, answer: Answer) => void;
}) {
  return fields.map((field) => {
    const id = `answer-${field.id}`;
    const problem = problems[field.id];
    const labelId = `${id}-label`;
    if (field.reference_target) {
      const answer = draft[field.id];
      return (
        <ReferenceField
          key={field.id}
          id={id}
          field={field}
          target={field.reference_target}
          value={typeof answer === "string" && answer ? answer : null}
          known={references[field.id]}
          error={problem ? `This ${problem}.` : undefined}
          disabled={disabled}
          onChange={(value) => onChange(field.id, value ?? "")}
        />
      );
    }
    return (
      <Field key={field.id} className="form-answer" data-kind={field.kind}>
        <FieldLabel id={labelId} htmlFor={id}>
          {field.label}
          {field.required ? null : <span className="settings-field__optional"> Optional</span>}
        </FieldLabel>
        <AnswerControl
          id={id}
          labelId={labelId}
          field={field}
          answer={draft[field.id]}
          invalid={Boolean(problem)}
          disabled={disabled}
          onChange={(answer) => onChange(field.id, answer)}
        />
        <FieldError id={`${id}-error`}>{problem ? `This ${problem}.` : null}</FieldError>
      </Field>
    );
  });
}

function AnswerControl({
  id,
  labelId,
  field,
  answer,
  invalid,
  disabled,
  onChange,
}: {
  id: string;
  labelId: string;
  field: Schemas["FormField"];
  answer: Answer | undefined;
  invalid: boolean;
  disabled: boolean;
  onChange: (answer: Answer) => void;
}) {
  const shared = {
    id,
    disabled,
    "aria-invalid": invalid || undefined,
    "aria-describedby": invalid ? `${id}-error` : undefined,
  };
  const text = typeof answer === "string" ? answer : "";
  const options = field.options.map((option) => ({ value: option, label: option }));
  const clear = !field.required && text ? [{ value: "", label: "None" }] : [];
  switch (field.kind) {
    case "checkbox":
      return (
        <Checkbox {...shared} aria-labelledby={labelId} checked={answer === true} onCheckedChange={(next) => onChange(next === true)} />
      );
    case "choice":
      return <Select {...shared} className="settings-select" value={text} options={[...clear, ...options]} placeholder="Choose" onValueChange={onChange} />;
    case "choices":
      return (
        <MultiSelect
          {...shared}
          className="settings-select"
          values={Array.isArray(answer) ? answer : []}
          options={options}
          placeholder="Choose"
          onValuesChange={onChange}
        />
      );
    case "long_text":
      return <Textarea {...shared} className="settings-input" rows={3} maxLength={5000} value={text} onChange={(event) => onChange(event.target.value)} />;
    case "reference":
    case "text":
    case "number":
    case "date":
      return (
        <Input
          {...shared}
          className="settings-input"
          type={field.kind === "date" ? "date" : "text"}
          inputMode={field.kind === "number" ? "decimal" : undefined}
          value={text}
          onChange={(event) => onChange(event.target.value)}
        />
      );
  }
  return <Input {...shared} className="settings-input" value={text} onChange={(event) => onChange(event.target.value)} />;
}
