import type { FormDraft, Schemas } from "@flowfokus/api";

type Answer = FormDraft[string];

export function SchemaForm({
  form,
  draft,
  problems,
  disabled,
  onChange,
}: {
  form: Pick<Schemas["Form"], "name" | "body" | "fields">;
  draft: FormDraft;
  problems: Record<string, string>;
  disabled: boolean;
  onChange: (fieldId: string, answer: Answer) => void;
}) {
  return (
    <fieldset className="plate schema-form" disabled={disabled}>
      <legend>{form.name}</legend>
      {form.body ? (
        <div className="schema-form__body" tabIndex={0} role="region" aria-label={`${form.name} text`}>
          {form.body}
        </div>
      ) : null}
      {form.fields.map((field) => (
        <SchemaField
          key={field.id}
          field={field}
          answer={draft[field.id]}
          problem={problems[field.id]}
          onChange={(answer) => onChange(field.id, answer)}
        />
      ))}
    </fieldset>
  );
}

interface FieldProps {
  field: Schemas["FormField"];
  answer: Answer | undefined;
  problem: string | undefined;
  onChange: (answer: Answer) => void;
}

function SchemaField({ field, answer, problem, onChange }: FieldProps) {
  const id = `answer-${field.id}`;
  const error = problem ? (
    <p className="schema-form__problem" id={`${id}-problem`}>
      This {problem}.
    </p>
  ) : null;
  const optional = field.required ? null : <span className="field__hint"> (optional)</span>;
  const invalid = {
    "aria-invalid": problem ? true : undefined,
    "aria-describedby": problem ? `${id}-problem` : undefined,
  } as const;

  if (field.kind === "checkbox") {
    return (
      <div className="schema-form__field">
        <label className="schema-form__option">
          <input type="checkbox" id={id} checked={answer === true} onChange={(event) => onChange(event.target.checked)} {...invalid} />
          <span>
            {field.label}
            {optional}
          </span>
        </label>
        {error}
      </div>
    );
  }
  if (field.kind === "choices") {
    const chosen = Array.isArray(answer) ? answer : [];
    return (
      <div className="schema-form__field" role="group" aria-labelledby={`${id}-label`} {...invalid}>
        <span className="schema-form__label" id={`${id}-label`}>
          {field.label}
          {optional}
        </span>
        {field.options.map((option, index) => (
          <label key={option} className="schema-form__option">
            <input
              type="checkbox"
              id={index === 0 ? id : undefined}
              checked={chosen.includes(option)}
              onChange={(event) => onChange(event.target.checked ? [...chosen, option] : chosen.filter((item) => item !== option))}
            />
            <span>{option}</span>
          </label>
        ))}
        {error}
      </div>
    );
  }
  return (
    <div className="schema-form__field">
      <label className="schema-form__label" htmlFor={id}>
        {field.label}
        {optional}
      </label>
      <TextAnswer id={id} field={field} value={typeof answer === "string" ? answer : ""} onChange={onChange} invalid={invalid} />
      {error}
    </div>
  );
}

function TextAnswer({
  id,
  field,
  value,
  onChange,
  invalid,
}: {
  id: string;
  field: Schemas["FormField"];
  value: string;
  onChange: (answer: string) => void;
  invalid: { "aria-invalid": true | undefined; "aria-describedby": string | undefined };
}) {
  const shared = { id, className: "input", value, required: field.required, ...invalid };
  if (field.kind === "long_text") {
    return <textarea {...shared} rows={4} maxLength={5000} onChange={(event) => onChange(event.target.value)} />;
  }
  if (field.kind === "choice") {
    return (
      <select {...shared} onChange={(event) => onChange(event.target.value)}>
        <option value="">Choose</option>
        {field.options.map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </select>
    );
  }
  return (
    <input
      {...shared}
      type={field.kind === "date" ? "date" : "text"}
      inputMode={field.kind === "number" ? "decimal" : undefined}
      maxLength={field.kind === "date" ? undefined : 500}
      onChange={(event) => onChange(event.target.value)}
    />
  );
}
