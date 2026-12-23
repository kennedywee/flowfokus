import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import { MultiSelect, Select } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { newField } from "../forms/facts";
import { choices, FieldRow, keyOf } from "../forms/FieldRow";
import { MoveUp, moveUp } from "../forms/MoveUp";
import {
  addItem,
  ASKED_LINE,
  type BusinessEdit,
  type CheckEdit,
  chooseReads,
  isBuiltIn,
  newCheck,
  type FieldRecord,
  RECORD_FIELDS_LABEL,
  RECORD_PAGE_LABEL,
  RECORDS,
  recordType,
  type SidebarGroupEdit,
  type SidebarItemEdit,
  sidebarPages,
  startSidebar,
  unusedPages,
} from "./business";
import { type AppEdit, blockObjects, fieldProblemKey } from "./facts";
import { Part } from "./LogicEditor";
import { AddButton, EditorCard } from "./ObjectsEditor";
import { objectOptions, Title } from "./PagesEditor";

const MAX_RECORD_FIELDS = 10;
const MAX_CHECKS = 10;
const MAX_READS = 5;
const MAX_GROUPS = 6;
const MAX_ITEMS = 15;

type AddedFields = BusinessEdit["recordFields"];

export function RecordFieldsEditor({
  recordFields,
  problems,
  onChange,
}: {
  recordFields: AddedFields;
  problems: Record<string, string>;
  onChange: (recordFields: AddedFields) => void;
}) {
  const put = (record: FieldRecord, fields: AddedFields[FieldRecord]) => onChange({ ...recordFields, [record]: fields });
  return RECORDS.map((record) => {
    const fields = recordFields[record];
    const title = RECORD_FIELDS_LABEL[record];
    return (
      <section key={record} className="app-card" aria-label={title}>
        <h2 className="app-card__title">{title}</h2>
        {fields.map((field, index) => (
          <FieldRow
            key={field.key}
            id={`record-field-${record}-${field.key}`}
            noun="Field"
            field={field}
            number={index + 1}
            problem={problems[fieldProblemKey(recordType(record), field.key)]}
            onChange={(next) => put(record, fields.map((item) => (item.key === field.key ? { ...item, ...next } : item)))}
            onMoveUp={index > 0 ? () => put(record, moveUp(fields, index)) : undefined}
            onRemove={() => put(record, fields.filter(({ key }) => key !== field.key))}
          />
        ))}
        <AddButton disabled={fields.length >= MAX_RECORD_FIELDS} onClick={() => put(record, [...fields, newField()])}>
          Add {record} field
        </AddButton>
      </section>
    );
  });
}

export function ChecksEditor({ edit, problems, onChange }: { edit: AppEdit; problems: Record<string, string>; onChange: (checks: CheckEdit[]) => void }) {
  const { checks } = edit.business;
  const objects = blockObjects(edit);
  const put = (key: string, next: Partial<CheckEdit>) => onChange(checks.map((check) => (check.key === key ? { ...check, ...next } : check)));
  return (
    <>
      {checks.map((check, index) => {
        const name = `check ${index + 1}`;
        const names = new Map(check.reads.map(({ as, object_type: type }) => [type, as]));
        return (
          <div key={check.key} className="app-use" role="group" aria-label={`Check ${index + 1}`}>
            <Title
              id={check.key}
              name={name}
              value={check.label}
              placeholder="Name"
              maxLength={60}
              problem={problems[check.key]}
              onChange={(label) => put(check.key, { label })}
              onRemove={() => onChange(checks.filter(({ key }) => key !== check.key))}
            />
            <Part label="Runs">
              <Select
                className="settings-select"
                aria-label={`When ${name} runs`}
                value={check.asked}
                options={choices(ASKED_LINE)}
                searchable={false}
                onValueChange={(value) => put(check.key, { asked: keyOf(ASKED_LINE, value) ?? check.asked })}
              />
            </Part>
            <Part label="Code also reads">
              <MultiSelect
                className="settings-select"
                aria-label={`Records ${name} also reads`}
                values={check.reads.map(({ object_type: type }) => type)}
                options={objectOptions(objects).map(({ value, label }) => {
                  const as = names.get(value);
                  return { value, label: as ? `${label} · records.${as}` : label };
                })}
                placeholder="Nothing"
                onValuesChange={(types) => put(check.key, { reads: chooseReads(check.reads, types.slice(0, MAX_READS), objects) })}
              />
            </Part>
          </div>
        );
      })}
      <AddButton disabled={checks.length >= MAX_CHECKS} onClick={() => onChange([...checks, newCheck()])}>
        Add check
      </AddButton>
    </>
  );
}

export function SidebarEditor({ edit: { business, pages }, onChange }: { edit: AppEdit; onChange: (sidebar: SidebarGroupEdit[]) => void }) {
  const { sidebar } = business;
  const unused = unusedPages(sidebar, pages);
  const put = (key: string, next: Partial<SidebarGroupEdit>) => onChange(sidebar.map((group) => (group.key === key ? { ...group, ...next } : group)));
  if (sidebar.length === 0) return <AddButton onClick={() => onChange(startSidebar(pages))}>Add sidebar</AddButton>;
  return (
    <>
      {sidebar.map((group, index) => (
        <EditorCard
          key={group.key}
          id={`sidebar-${group.key}`}
          noun="Group"
          number={index + 1}
          name={group.label}
          maxLength={40}
          problem={undefined}
          onName={(label) => put(group.key, { label })}
          onMoveUp={index > 0 ? () => onChange(moveUp(sidebar, index)) : undefined}
          onRemove={() => onChange(sidebar.filter(({ key }) => key !== group.key))}
        >
          {group.items.map((item, position) => (
            <SidebarItemRow
              key={item.key}
              item={item}
              name={`page ${position + 1} of group ${index + 1}`}
              options={sidebarPages(pages).filter(({ value }) => value === item.page || unused.some((page) => page.value === value))}
              onChange={(next) => put(group.key, { items: group.items.map((other) => (other.key === item.key ? { ...other, ...next } : other)) })}
              onMoveUp={position > 0 ? () => put(group.key, { items: moveUp(group.items, position) }) : undefined}
              onRemove={group.items.length > 1 ? () => put(group.key, { items: group.items.filter(({ key }) => key !== item.key) }) : undefined}
            />
          ))}
          <AddButton
            disabled={unused.length === 0 || group.items.length >= MAX_ITEMS}
            onClick={() => put(group.key, { items: addItem(group.items, unused) })}
          >
            Add page
          </AddButton>
        </EditorCard>
      ))}
      <AddButton
        disabled={unused.length === 0 || sidebar.length >= MAX_GROUPS}
        onClick={() => onChange([...sidebar, { key: crypto.randomUUID(), label: "", items: addItem([], unused) }])}
      >
        Add group
      </AddButton>
    </>
  );
}

export function RecordPagesEditor({
  recordPages,
  onChange,
}: {
  recordPages: BusinessEdit["recordPages"];
  onChange: (recordPages: BusinessEdit["recordPages"]) => void;
}) {
  return RECORDS.map((record) => {
    const page = RECORD_PAGE_LABEL[record];
    const sections = recordPages[record];
    const put = (next: typeof sections) => onChange({ ...recordPages, [record]: next });
    return (
      <section key={record} className="app-card" aria-label={page}>
        <h3 className="app-card__title">{page}</h3>
        <ol className="app-sections">
          {sections.map((section, index) => {
            const name = `${section.label} on the ${page.toLowerCase()}`;
            return (
              <li key={section.id} className="app-sections__row" data-hidden={section.hidden || undefined}>
                <span>{section.label}</span>
                {section.kept ? null : (
                  <Switch
                    aria-label={`Show ${name}`}
                    checked={!section.hidden}
                    onCheckedChange={(shown) => put(sections.map((other) => (other.id === section.id ? { ...other, hidden: !shown } : other)))}
                  />
                )}
                <MoveUp name={name} onMove={index > 0 ? () => put(moveUp(sections, index)) : undefined} />
              </li>
            );
          })}
        </ol>
      </section>
    );
  });
}

function SidebarItemRow({
  item,
  name,
  options,
  onChange,
  onMoveUp,
  onRemove,
}: {
  item: SidebarItemEdit;
  name: string;
  options: { value: string; label: string }[];
  onChange: (next: Partial<SidebarItemEdit>) => void;
  onMoveUp: (() => void) | undefined;
  onRemove: (() => void) | undefined;
}) {
  const usual = options.find(({ value }) => value === item.page)?.label ?? "Name";
  return (
    <div className="app-place" role="group" aria-label={name.charAt(0).toUpperCase() + name.slice(1)}>
      <Select
        className={isBuiltIn(item.page) ? "settings-select" : "settings-select app-place__whole"}
        aria-label={`Choose ${name}`}
        value={item.page}
        options={options}
        onValueChange={(page) => onChange({ page, label: "" })}
      />
      {isBuiltIn(item.page) ? (
        <Input
          className="settings-input"
          aria-label={`Name of ${name}`}
          placeholder={usual}
          maxLength={40}
          value={item.label}
          onChange={(event) => onChange({ label: event.target.value })}
        />
      ) : null}
      <MoveUp name={name} onMove={onMoveUp} />
      <Button type="button" variant="ghost" size="compact" className="button--icon" aria-label={`Remove ${name}`} disabled={!onRemove} onClick={onRemove}>
        <Icon name="close" aria-hidden="true" focusable="false" />
      </Button>
    </div>
  );
}
