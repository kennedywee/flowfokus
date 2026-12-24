import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field";
import { Icon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import { MultiSelect, Select } from "@/components/ui/select";
import { REFERENCE_LABEL } from "../forms/facts";
import { choices, keyOf } from "../forms/FieldRow";
import {
  type AppEdit,
  blockObjects,
  BLOCK_LABEL,
  type BlockEdit,
  newBlock,
  newPage,
  newPanel,
  pageFields,
  type ObjectEdit,
  type PageEdit,
  type PanelEdit,
} from "./facts";
import { hasBusiness } from "./business";
import { filterOptions } from "./logic";
import { AddButton, EditorCard } from "./ObjectsEditor";

const MAX_PAGES = 5;
const MAX_BLOCKS = 12;
const MAX_PANELS = 15;
const MAX_COLUMNS = 6;
const MAX_PANEL_COLUMNS = 4;

export const nameOf = ({ name }: ObjectEdit, index: number) => name.trim() || `Object ${index + 1}`;
export const objectOptions = (objects: ObjectEdit[]) => objects.map((object, index) => ({ value: object.type, label: nameOf(object, index) }));
export const fieldOptions = (object: Pick<ObjectEdit, "fields"> | undefined) =>
  (object?.fields ?? []).map(({ key, label }, index) => ({ value: key, label: label.trim() || `Field ${index + 1}` }));

export function PagesEditor({
  edit,
  problems,
  onChange,
}: {
  edit: AppEdit;
  problems: Record<string, string>;
  onChange: (pages: PageEdit[]) => void;
}) {
  const { pages } = edit;
  const objects = blockObjects(edit);
  const put = (key: string, next: Partial<PageEdit>) => onChange(pages.map((page) => (page.key === key ? { ...page, ...next } : page)));
  return (
    <>
      {pages.map((page, index) => (
        <EditorCard
          key={page.key}
          id={`page-${page.key}`}
          noun="Page"
          number={index + 1}
          name={page.title}
          problem={problems[page.key]}
          onName={(title) => put(page.key, { title })}
          onRemove={hasBusiness(edit.business) || pages.length > 1 ? () => onChange(pages.filter(({ key }) => key !== page.key)) : undefined}
        >
          {page.blocks.map((block, position) => (
            <BlockRow
              key={block.key}
              block={block}
              name={`block ${position + 1}`}
              objects={objects}
              problem={problems[block.key]}
              onChange={(next) => put(page.key, { blocks: page.blocks.map((item) => (item.key === block.key ? { ...item, ...next } : item)) })}
              onRemove={page.blocks.length > 1 ? () => put(page.key, { blocks: page.blocks.filter(({ key }) => key !== block.key) }) : undefined}
            />
          ))}
          <AddButton disabled={page.blocks.length >= MAX_BLOCKS} onClick={() => put(page.key, { blocks: [...page.blocks, newBlock(objects[0])] })}>
            Add block
          </AddButton>
        </EditorCard>
      ))}
      <AddButton disabled={pages.length >= MAX_PAGES} onClick={() => onChange([...pages, newPage(objects[0])])}>
        Add page
      </AddButton>
    </>
  );
}

function BlockRow({
  block,
  name,
  objects,
  problem,
  onChange,
  onRemove,
}: {
  block: BlockEdit;
  name: string;
  objects: ObjectEdit[];
  problem: string | undefined;
  onChange: (next: Partial<BlockEdit>) => void;
  onRemove: (() => void) | undefined;
}) {
  const object = objects.find(({ type }) => type === block.objectType);
  return (
    <div className="app-use" role="group" aria-label={name.charAt(0).toUpperCase() + name.slice(1)}>
      <Title id={block.key} name={name} value={block.title} problem={problem} onChange={(title) => onChange({ title })} onRemove={onRemove} />
      <Select
        className="settings-select"
        aria-label={`Kind of ${name}`}
        value={block.kind}
        options={choices(BLOCK_LABEL).filter(({ value }) => value !== "view" || block.view !== undefined)}
        searchable={false}
        onValueChange={(value) => {
          const kind = keyOf(BLOCK_LABEL, value) ?? block.kind;
          onChange({ kind, ...(kind === "table" && block.columns.length === 0 ? { columns: newBlock(object).columns } : {}) });
        }}
      />
      <Select
        className="settings-select"
        aria-label={`Object of ${name}`}
        value={block.objectType}
        options={objectOptions(objects)}
        placeholder="Object"
        searchable={false}
        onValueChange={(value) => {
          const { objectType, columns, filter } = newBlock(objects.find(({ type }) => type === value));
          onChange({ objectType, columns, filter });
        }}
      />
      <Select
        className="settings-select"
        aria-label={`Entries in ${name}`}
        value={block.filter}
        options={filterOptions(object)}
        placeholder="Entries"
        onValueChange={(filter) => onChange({ filter })}
      />
      {block.kind === "table" ? (
        <Columns name={name} options={fieldOptions(object)} max={MAX_COLUMNS} values={block.columns} onChange={(columns) => onChange({ columns })} />
      ) : null}
    </div>
  );
}

export function PanelsEditor({
  edit: { objects, panels },
  problems,
  onChange,
}: {
  edit: AppEdit;
  problems: Record<string, string>;
  onChange: (panels: PanelEdit[]) => void;
}) {
  const linked = objects.filter((object) => pageFields(object).length > 0);
  const [first] = linked;
  if (!first && panels.length === 0) return <p className="settings-empty">No object has a Member, Program, or Sale field.</p>;
  const put = (key: string, next: Partial<PanelEdit>) => onChange(panels.map((panel) => (panel.key === key ? { ...panel, ...next } : panel)));
  return (
    <>
      {panels.map((panel, index) => {
        const name = `section ${index + 1}`;
        const object = objects.find(({ type }) => type === panel.objectType);
        const references = pageFields(object).map(({ key, label, target }) => ({ value: key, label: `${REFERENCE_LABEL[target]} page · ${label.trim() || "Unnamed field"}` }));
        return (
          <div key={panel.key} className="app-use" role="group" aria-label={`Section ${index + 1}`}>
            <Title
              id={panel.key}
              name={name}
              value={panel.title}
              problem={problems[panel.key]}
              onChange={(title) => put(panel.key, { title })}
              onRemove={() => onChange(panels.filter(({ key }) => key !== panel.key))}
            />
            <Select
              className="settings-select"
              aria-label={`Object of ${name}`}
              value={panel.objectType}
              options={objectOptions(objects).filter(({ value }) => linked.some(({ type }) => type === value))}
              placeholder="Object"
              searchable={false}
              onValueChange={(value) => {
                const next = linked.find(({ type }) => type === value);
                if (next) put(panel.key, { ...newPanel(next), key: panel.key, title: panel.title });
              }}
            />
            <Select
              className="settings-select"
              aria-label={`Page of ${name}`}
              value={panel.referenceField}
              options={references}
              placeholder="Page"
              searchable={false}
              onValueChange={(referenceField) => put(panel.key, { referenceField })}
            />
            <Columns name={name} options={fieldOptions(object)} max={MAX_PANEL_COLUMNS} values={panel.columns} onChange={(columns) => put(panel.key, { columns })} />
          </div>
        );
      })}
      <AddButton disabled={!first || panels.length >= MAX_PANELS} onClick={() => first && onChange([...panels, newPanel(first)])}>
        Add section
      </AddButton>
    </>
  );
}

export function Columns({
  name,
  label = "Columns",
  options,
  max,
  values,
  onChange,
}: {
  name: string;
  label?: string;
  options: { value: string; label: string }[];
  max: number;
  values: string[];
  onChange: (columns: string[]) => void;
}) {
  return (
    <MultiSelect
      className="settings-select"
      aria-label={`${label} of ${name}`}
      values={values}
      options={options}
      placeholder={label}
      onValuesChange={(next) => onChange(next.slice(0, max))}
    />
  );
}

export function Title({
  id,
  name,
  value,
  placeholder = "Title",
  maxLength = 100,
  problem,
  onChange,
  onRemove,
}: {
  id: string;
  name: string;
  value: string;
  placeholder?: string;
  maxLength?: number;
  problem: string | undefined;
  onChange: (title: string) => void;
  onRemove: (() => void) | undefined;
}) {
  return (
    <div className="app-use__title">
      <div className="app-card__head">
        <Input
          className="settings-input"
          aria-label={`${placeholder} of ${name}`}
          placeholder={placeholder}
          maxLength={maxLength}
          value={value}
          aria-invalid={problem ? true : undefined}
          aria-describedby={problem ? `${id}-error` : undefined}
          onChange={(event) => onChange(event.target.value)}
        />
        <Button type="button" variant="ghost" size="compact" className="button--icon" aria-label={`Remove ${name}`} disabled={!onRemove} onClick={onRemove}>
          <Icon name="close" aria-hidden="true" focusable="false" />
        </Button>
      </div>
      <FieldError id={`${id}-error`}>{problem}</FieldError>
    </div>
  );
}
