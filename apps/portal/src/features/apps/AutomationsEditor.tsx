import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { FieldError } from "@/components/ui/field";
import { Icon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import { MultiSelect, Select } from "@/components/ui/select";
import {
  ADD_ENTRY,
  type AutomationEdit,
  changeAutomation,
  dayOptions,
  fillChoice,
  fillFits,
  fillOptions,
  isDated,
  isEvent,
  matchOptions,
  newAutomation,
  pickKind,
  pickOptions,
  type Picks,
  runOptions,
  startOptions,
  TYPED,
} from "./automations";
import type { ObjectEdit } from "./facts";
import { type EditorProps, MAX_PER_OBJECT, ObjectCards, Part } from "./LogicEditor";
import { AddButton } from "./ObjectsEditor";

const PICKS = {
  programs: { label: "Programs", all: "All programs", unknown: "Unknown program" },
  products: { label: "Products", all: "All products", unknown: "Unknown product" },
} as const;

export function AutomationsEditor({ objects, problems, onChange, picks }: EditorProps & { picks: Picks }) {
  const put = (type: string, automations: AutomationEdit[]) =>
    onChange(objects.map((object) => (object.type === type ? { ...object, automations } : object)));
  return (
    <ObjectCards objects={objects}>
      {(object) => (
        <>
          {object.automations.map((automation, index) => (
            <AutomationRow
              key={automation.key}
              object={object}
              automation={automation}
              picks={picks}
              name={`automation ${index + 1}`}
              problem={problems[automation.key]}
              onChange={(next) =>
                put(object.type, object.automations.map((item) => (item.key === automation.key ? changeAutomation(object, item, next) : item)))
              }
              onRemove={() => put(object.type, object.automations.filter(({ key }) => key !== automation.key))}
            />
          ))}
          <AddButton
            disabled={object.automations.length >= MAX_PER_OBJECT}
            onClick={() => put(object.type, [...object.automations, newAutomation(object)])}
          >
            Add automation
          </AddButton>
        </>
      )}
    </ObjectCards>
  );
}

function AutomationRow({
  object,
  automation,
  picks,
  name,
  problem,
  onChange,
  onRemove,
}: {
  object: ObjectEdit;
  automation: AutomationEdit;
  picks: Picks;
  name: string;
  problem: string | undefined;
  onChange: (next: Partial<AutomationEdit>) => void;
  onRemove: () => void;
}) {
  const title = name.charAt(0).toUpperCase() + name.slice(1);
  const errorId = `automation-${automation.key}-error`;
  const invalid = problem ? { "aria-invalid": true, "aria-describedby": errorId } : {};
  const chosenFrom = pickKind(automation.start);
  const isAdding = automation.action === ADD_ENTRY;
  const wrongFields = problem && isAdding ? object.fields.filter((field) => !fillFits(field, automation.start, automation.adds[field.key])).map(({ key }) => key) : [];
  const invalidChoice = wrongFields.length > 0 ? {} : invalid;
  return (
    <div className="app-use" role="group" aria-label={title}>
      <div className="app-use__title">
        <div className="app-card__head">
          <span className="app-card__title">{title}</span>
          <Button type="button" variant="ghost" size="compact" className="button--icon" aria-label={`Remove ${name}`} onClick={onRemove}>
            <Icon name="close" aria-hidden="true" focusable="false" />
          </Button>
        </div>
        <FieldError id={errorId}>{problem}</FieldError>
      </div>
      <Part label="When">
        <Select
          className="settings-select"
          aria-label={`Start of ${name}`}
          value={automation.start}
          options={startOptions(object)}
          placeholder="Start"
          onValueChange={(start) => onChange({ start })}
          {...invalidChoice}
        />
      </Part>
      {isDated(object, automation) ? (
        <Part label="Day">
          <Select
            className="settings-select"
            aria-label={`Day of ${name}`}
            value={automation.days}
            options={dayOptions(automation.days)}
            searchable={false}
            onValueChange={(days) => onChange({ days })}
          />
        </Part>
      ) : null}
      {chosenFrom ? (
        <Part label={PICKS[chosenFrom].label}>
          <MultiSelect
            className="settings-select"
            aria-label={`${PICKS[chosenFrom].label} of ${name}`}
            values={automation.picks}
            options={pickOptions(picks[chosenFrom], automation.picks, PICKS[chosenFrom].unknown)}
            placeholder={PICKS[chosenFrom].all}
            onValuesChange={(values) => onChange({ picks: values })}
          />
        </Part>
      ) : null}
      {automation.start === "booking.confirmed" ? (
        <label className="form-question__toggle app-use__title">
          <Checkbox checked={automation.first} onCheckedChange={(next) => onChange({ first: next === true })} />
          First booking of a member only
        </label>
      ) : null}
      <div className="app-use__group">
        <Part label="Runs">
          <Select
            className="settings-select"
            aria-label={`Action of ${name}`}
            value={automation.action}
            options={runOptions(object, automation.start)}
            placeholder="Action"
            onValueChange={(action) => onChange({ action })}
            {...invalidChoice}
          />
        </Part>
        {isEvent(automation.start) && !isAdding ? (
          <Part label="Entries with the same">
            <Select
              className="settings-select"
              aria-label={`Entries of ${name} with the same`}
              value={automation.match}
              options={matchOptions(object, automation.start)}
              placeholder="Field"
              onValueChange={(match) => onChange({ match })}
              {...invalidChoice}
            />
          </Part>
        ) : null}
      </div>
      {isAdding ? (
        <div className="app-use__group app-use__entry" role="group" aria-label={`Entry of ${name}`}>
          <Fills object={object} automation={automation} name={name} wrong={wrongFields} errorId={errorId} onChange={(adds) => onChange({ adds })} />
        </div>
      ) : null}
    </div>
  );
}

function Fills({
  object,
  automation: { adds, start },
  name,
  wrong,
  errorId,
  onChange,
}: {
  object: ObjectEdit;
  automation: AutomationEdit;
  name: string;
  wrong: readonly string[];
  errorId: string;
  onChange: (adds: AutomationEdit["adds"]) => void;
}) {
  return object.fields.map((field, index) => {
    const label = field.label.trim() || `Field ${index + 1}`;
    const fill = adds[field.key];
    const choice = fillChoice(fill);
    const invalid = wrong.includes(field.key) ? { "aria-invalid": true, "aria-describedby": errorId } : {};
    const set = (value: string) => onChange({ ...adds, [field.key]: value });
    return (
      <Part key={field.key} label={label}>
        <Select
          className="settings-select"
          aria-label={`${label} of the entry that ${name} adds`}
          value={choice}
          options={fillOptions(field, start)}
          placeholder="Value"
          onValueChange={set}
          {...(choice === TYPED ? {} : invalid)}
        />
        {choice === TYPED ? (
          <Input
            className="settings-input"
            aria-label={`${field.kind === "number" ? "Number" : "Text"} for ${label} in ${name}`}
            inputMode={field.kind === "number" ? "decimal" : undefined}
            value={fill?.slice(TYPED.length) ?? ""}
            maxLength={500}
            onChange={(event) => set(`${TYPED}${event.target.value}`)}
            {...invalid}
          />
        ) : null}
      </Part>
    );
  });
}
