import type { Schemas } from "@flowfokus/api";
import type { IconName } from "@/components/ui/icon";
import type { FieldDraft } from "../forms/facts";
import { editFields, fieldProblems, newField, optionLines, hasOptions } from "../forms/facts";

type Manifest = Schemas["AppManifest"];
type Filter = Schemas["AppFilter"];

export const APP_ICON: Record<Schemas["AppIcon"], IconName> = {
  item: "customItem",
  activity: "activity",
  schedule: "schedule",
  location: "location",
  people: "members",
  products: "products",
  time: "length",
};

export const APP_ICON_LABEL: Record<Schemas["AppIcon"], string> = {
  item: "Item",
  activity: "Activity",
  schedule: "Calendar",
  location: "Location",
  people: "People",
  products: "Products",
  time: "Time",
};

export const BLOCK_LABEL: Record<Schemas["AppBlock"]["kind"], string> = { metric: "Count", table: "Table" };

const ACTION: Record<Schemas["AppChange"]["action"], string> = { added: "Added", changed: "Changed", removed: "Removed" };
const SUBJECT: Record<Schemas["AppChange"]["subject"], string> = {
  app: "app name or icon",
  object: "object",
  field: "field",
  page: "page",
  member_panel: "member panel",
};

export function changeText({ action, subject, name, parent, entry_count }: Schemas["AppChange"]): string {
  const what = subject === "app" ? `${ACTION[action]} ${SUBJECT.app}` : `${ACTION[action]} ${SUBJECT[subject]} ${name}`;
  const kept = entry_count ? ` · ${entry_count} ${entry_count === 1 ? "entry" : "entries"} kept` : "";
  return `${what}${parent ? ` in ${parent}` : ""}${kept}`;
}

export function appState({ archived_at, live_version, has_draft }: Schemas["AppSummary"]): string {
  if (archived_at) return "Archived";
  if (live_version === null) return "Draft";
  return has_draft ? "Live · Draft changes" : "Live";
}

export interface BlockEdit {
  key: string;
  kind: Schemas["AppBlock"]["kind"];
  title: string;
  objectType: string;
  columns: string[];
  filter: string;
}

export interface PageEdit {
  key: string;
  slug: string | null;
  title: string;
  blocks: BlockEdit[];
}

export interface PanelEdit {
  key: string;
  title: string;
  objectType: string;
  referenceField: string;
  columns: string[];
}

export interface ObjectEdit {
  type: string;
  name: string;
  fields: FieldDraft[];
}

export interface AppEdit {
  name: string;
  icon: Schemas["AppIcon"];
  objects: ObjectEdit[];
  pages: PageEdit[];
  panels: PanelEdit[];
}

const NO_FILTER = "all";
const filterKey = ({ field, value }: Filter) => JSON.stringify([field, value]);

function readFilter(key: string): Filter | undefined {
  if (key === NO_FILTER) return undefined;
  const [field, value] = JSON.parse(key) as [string, string | boolean];
  return { field, value };
}

export function filterOptions(object: ObjectEdit | undefined): { value: string; label: string }[] {
  const filters = (object?.fields ?? []).flatMap(({ key: field, label, kind, options }) => {
    if (kind === "choice") return optionLines(options).map((value) => ({ value: filterKey({ field, value }), label: `${label}: ${value}` }));
    if (kind !== "checkbox") return [];
    return [true, false].map((value) => ({ value: filterKey({ field, value }), label: `${label}: ${value ? "Yes" : "No"}` }));
  });
  return [{ value: NO_FILTER, label: "Every entry" }, ...filters];
}

export const memberFields = (object: ObjectEdit | undefined) =>
  (object?.fields ?? []).filter(({ reference_target }) => reference_target === "member");

export function newObject(): ObjectEdit {
  return { type: crypto.randomUUID(), name: "", fields: [{ ...newField(), label: "Name", required: true }] };
}

export function newBlock(object: ObjectEdit | undefined): BlockEdit {
  return {
    key: crypto.randomUUID(),
    kind: "table",
    title: object?.name ?? "",
    objectType: object?.type ?? "",
    columns: object?.fields.slice(0, 4).map(({ key }) => key) ?? [],
    filter: NO_FILTER,
  };
}

export const newPage = (object: ObjectEdit | undefined): PageEdit => ({
  key: crypto.randomUUID(),
  slug: null,
  title: "",
  blocks: [newBlock(object)],
});

export function newPanel(object: ObjectEdit): PanelEdit {
  const [reference] = memberFields(object);
  return {
    key: crypto.randomUUID(),
    title: object.name,
    objectType: object.type,
    referenceField: reference?.key ?? "",
    columns: object.fields.filter((field) => field !== reference).slice(0, 3).map(({ key }) => key),
  };
}

export function editApp(manifest: Manifest | null, live: Manifest | null): AppEdit {
  if (!manifest) {
    const object = newObject();
    return { name: "", icon: "item", objects: [object], pages: [newPage(object)], panels: [] };
  }
  const applied = new Set(live?.objects.flatMap(({ type, fields }) => fields.map(({ id }) => `${type}/${id}`)));
  return {
    name: manifest.name,
    icon: manifest.icon,
    objects: manifest.objects.map(({ type, name, fields }) => ({
      type,
      name,
      fields: editFields(fields.map((field) => ({ ...field, highlight: false }))).map(({ id, ...field }) =>
        id !== undefined && applied.has(`${type}/${id}`) ? { ...field, id } : field,
      ),
    })),
    pages: manifest.pages.map(({ slug, title, blocks }) => ({
      key: slug,
      slug,
      title,
      blocks: blocks.map((block) => ({
        key: crypto.randomUUID(),
        kind: block.kind,
        title: block.title,
        objectType: block.object_type,
        columns: block.kind === "table" ? block.columns : [],
        filter: block.filter ? filterKey(block.filter) : NO_FILTER,
      })),
    })),
    panels: manifest.member_panels.map((panel) => ({
      key: crypto.randomUUID(),
      title: panel.title,
      objectType: panel.object_type,
      referenceField: panel.reference_field,
      columns: panel.columns,
    })),
  };
}

export function fitUses(edit: AppEdit): AppEdit {
  const objects = new Map(edit.objects.map((object) => [object.type, object]));
  const keep = (type: string, columns: string[]) =>
    columns.filter((column) => objects.get(type)?.fields.some(({ key }) => key === column));
  return {
    ...edit,
    pages: edit.pages.map((page) => ({
      ...page,
      blocks: page.blocks.map((block) => ({
        ...block,
        columns: keep(block.objectType, block.columns),
      })),
    })),
    panels: edit.panels.map((panel) => ({ ...panel, columns: keep(panel.objectType, panel.columns) })),
  };
}

function pageSlug(title: string, taken: ReadonlySet<string>): string {
  const plain = title
    .normalize("NFKD")
    .replace(/\p{Mn}+/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, 50)
    .replace(/^-+|-+$/g, "");
  const base = plain || "page";
  let slug = base;
  for (let n = 2; taken.has(slug); n += 1) slug = `${base}-${n}`;
  return slug;
}

export function appManifest(edit: AppEdit): Manifest {
  const slugs = new Set(edit.pages.flatMap(({ slug }) => slug ?? []));
  return {
    schema_version: 1,
    name: edit.name.trim(),
    icon: edit.icon,
    objects: edit.objects.map(({ type, name, fields }) => ({
      type,
      name: name.trim(),
      fields: fields.map(({ key, label, kind, required, options, reference_target }) => ({
        id: key,
        label: label.trim(),
        kind,
        required,
        options: hasOptions(kind) ? optionLines(options) : [],
        ...(kind === "reference" && reference_target ? { reference_target } : {}),
      })),
    })),
    pages: edit.pages.map(({ slug: kept, title, blocks }) => {
      const slug = kept ?? pageSlug(title, slugs);
      slugs.add(slug);
      return {
        slug,
        title: title.trim(),
        blocks: blocks.map(({ kind, title: blockTitle, objectType, columns, filter: key }) => {
          const filter = readFilter(key);
          const shared = { title: blockTitle.trim(), object_type: objectType, ...(filter ? { filter } : {}) };
          return kind === "table" ? { kind, ...shared, columns } : { kind, ...shared };
        }),
      };
    }),
    member_panels: edit.panels.map(({ title, objectType, referenceField, columns }) => ({
      title: title.trim(),
      object_type: objectType,
      reference_field: referenceField,
      columns,
    })),
  };
}

export type EditorPart = "objects" | "pages" | "panels";

export const fieldProblemKey = (type: string, field: string) => `${type}/${field}`;

export function appProblems(edit: AppEdit): Record<EditorPart | "app", Record<string, string>> {
  const app: Record<string, string> = {};
  const objects: Record<string, string> = {};
  const pages: Record<string, string> = {};
  const panels: Record<string, string> = {};
  if (!edit.name.trim()) app.name = "Enter a name, for example Locker rentals";
  for (const object of edit.objects) {
    if (!object.name.trim()) objects[object.type] = "Enter a name, for example Locker";
    else if (!object.fields.some(({ kind }) => kind === "text")) objects[object.type] = "Add a short text field to name each entry";
    for (const [field, problem] of Object.entries(fieldProblems(object.fields, "Enter a field name"))) {
      objects[fieldProblemKey(object.type, field)] = problem;
    }
  }
  for (const page of edit.pages) {
    if (!page.title.trim()) pages[page.key] = "Enter a page name";
    for (const block of page.blocks) {
      const object = edit.objects.find(({ type }) => type === block.objectType);
      if (!block.title.trim()) pages[block.key] = "Enter a title";
      else if (!object) pages[block.key] = "Choose an object";
      else if (!filterOptions(object).some(({ value }) => value === block.filter)) pages[block.key] = "Choose which entries to show";
      else if (block.kind === "table" && block.columns.length === 0) pages[block.key] = "Choose at least one column";
    }
  }
  for (const panel of edit.panels) {
    const object = edit.objects.find(({ type }) => type === panel.objectType);
    if (!panel.title.trim()) panels[panel.key] = "Enter a title";
    else if (!memberFields(object).some(({ key }) => key === panel.referenceField)) panels[panel.key] = "Choose an object with a Member field";
    else if (panel.columns.length === 0) panels[panel.key] = "Choose at least one column";
  }
  return { app, objects, pages, panels };
}

const PART_NAME: Record<string, string> = {
  objects: "object",
  fields: "field",
  pages: "page",
  blocks: "block",
  member_panels: "member panel",
};

export function appErrorText(details: Record<string, string[]> | undefined): string | undefined {
  const [found] = Object.entries(details ?? {});
  const message = found?.[1][0];
  if (!found || !message) return undefined;
  const steps = found[0].split(".");
  const place = steps.flatMap((step, index) => {
    const number = Number(steps[index + 1]);
    return PART_NAME[step] && Number.isInteger(number) ? [`${PART_NAME[step]} ${number + 1}`] : [];
  });
  const text = place.join(", ");
  return text ? `${text.charAt(0).toUpperCase()}${text.slice(1)}: ${message}.` : `${message.charAt(0).toUpperCase()}${message.slice(1)}.`;
}
