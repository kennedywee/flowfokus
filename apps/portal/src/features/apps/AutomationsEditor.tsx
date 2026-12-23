import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field";
import { Icon } from "@/components/ui/icon";
import { Select } from "@/components/ui/select";
import { type AutomationEdit, automaticActions, dayOptions, isDated, newAutomation, startOptions } from "./automations";
import type { ObjectEdit } from "./facts";
import { type EditorProps, MAX_PER_OBJECT, ObjectCards, Part } from "./LogicEditor";
import { AddButton } from "./ObjectsEditor";

export function AutomationsEditor({ objects, problems, onChange }: EditorProps) {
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
              name={`automation ${index + 1}`}
              problem={problems[automation.key]}
              onChange={(next) =>
                put(object.type, object.automations.map((item) => (item.key === automation.key ? { ...item, ...next } : item)))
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
  name,
  problem,
  onChange,
  onRemove,
}: {
  object: ObjectEdit;
  automation: AutomationEdit;
  name: string;
  problem: string | undefined;
  onChange: (next: Partial<AutomationEdit>) => void;
  onRemove: () => void;
}) {
  const title = name.charAt(0).toUpperCase() + name.slice(1);
  const errorId = `automation-${automation.key}-error`;
  const invalid = problem ? { "aria-invalid": true, "aria-describedby": errorId } : {};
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
          {...invalid}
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
      <Part label="Runs">
        <Select
          className="settings-select"
          aria-label={`Action of ${name}`}
          value={automation.action}
          options={automaticActions(object)}
          placeholder="Action"
          onValueChange={(action) => onChange({ action })}
          {...invalid}
        />
      </Part>
    </div>
  );
}
