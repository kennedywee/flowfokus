import { findRecordKind, RECORD_KINDS, type Schemas } from "@flowfokus/api";
import type { IconName } from "@/components/ui/icon";
import type { FieldDraft } from "../forms/facts";
import { editFields, fieldProblems, newField, optionLines, hasOptions } from "../forms/facts";
import { type AutomationEdit, automationProblem, editAutomations } from "./automations";
import {
  type ActionEdit,
  actionProblem,
  editLogic,
  filterKey,
  filterOptions,
  fitLogic,
  logicManifest,
  NO_FILTER,
  readFilter,
  type RuleEdit,
  ruleProblem,
} from "./logic";

type Manifest = Schemas["AppManifest"];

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

export const BLOCK_LABEL: Record<Schemas["AppBlock"]["kind"], string> = { metric: "Count", table: "Table", screen: "Screen" };

const ACTION: Record<Schemas["AppChange"]["action"], string> = { added: "Added", changed: "Changed", removed: "Removed" };
const SUBJECT: Partial<Record<string, string>> & Record<Schemas["AppChange"]["subject"], string> = {
  app: "app name or icon",
  object: "object",
  field: "field",
  rule: "rule",
  action: "action",
  automation: "automation",
  code: "code",
  page: "page",
  member_panel: "section on the member page",
  program_panel: "section on the program page",
  sale_panel: "section on the sale page",
  site_page: "public page",
  record_field: "field",
  decision: "check",
  sidebar: "sidebar",
};
const UNNAMED: ReadonlySet<string> = new Set(["app", "code", "sidebar"]);

export function changeText({ action, subject, name, parent, entry_count }: Schemas["AppChange"]): string {
  const what = UNNAMED.has(subject) ? `${ACTION[action]} ${SUBJECT[subject]}` : `${ACTION[action]} ${SUBJECT[subject] ?? "part"} ${name}`;
  const kept = entry_count ? ` · ${entry_count} ${entry_count === 1 ? "entry" : "entries"} kept` : "";
  return `${what}${parent ? ` in ${parent}` : ""}${kept}`;
}

export function appState({ archived_at, live_version, has_draft }: Schemas["AppSummary"]): string {
  if (archived_at) return "Archived";
  if (live_version === null) return "Draft";
  return has_draft ? "Live · Draft changes" : "Live";
}

export function openFirst(apps: readonly Schemas["AppSummary"][]): Schemas["AppSummary"][] {
  return [...apps].sort((a, b) => Number(a.archived_at !== null) - Number(b.archived_at !== null));
}

export interface BlockEdit {
  key: string;
  kind: Schemas["AppBlock"]["kind"];
  title: string;
  objectType: string;
  columns: string[];
  filter: string;
  draw: string | null;
  reads?: Schemas["AppRead"][];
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

export interface SitePageEdit {
  key: string;
  slug: string | null;
  title: string;
  objectType: string;
  columns: string[];
  filter: string;
  memberField: string;
  memberColumns: string[];
}

export interface ObjectEdit {
  type: string;
  name: string;
  fields: FieldDraft[];
  rules: RuleEdit[];
  actions: ActionEdit[];
  automations: AutomationEdit[];
}

export interface AppEdit {
  name: string;
  icon: Schemas["AppIcon"];
  objects: ObjectEdit[];
  pages: PageEdit[];
  panels: PanelEdit[];
  sitePages: SitePageEdit[];
  code: string;
  business: Business;
}

// WHY: The editor has no fields for these parts, so it keeps them as they are. The assistant changes them.
type Business = Pick<Manifest, "record_fields" | "decisions" | "sidebar">;

const PANEL_PARTS = { member: "member_panels", program: "program_panels", sale: "sale_panels" } as const;
type PanelTarget = keyof typeof PANEL_PARTS;

const PANEL_TARGETS = ["member", "program", "sale"] as const satisfies PanelTarget[];
const MAX_PANELS = 5;

const panelTarget = ({ reference_target }: FieldDraft): PanelTarget | undefined => PANEL_TARGETS.find((target) => target === reference_target);

export const pageFields = (object: ObjectEdit | undefined) =>
  (object?.fields ?? []).flatMap((field) => {
    const target = panelTarget(field);
    return target ? [{ key: field.key, label: field.label, target }] : [];
  });

const targetOf = ({ objects }: AppEdit, { objectType, referenceField }: PanelEdit) =>
  pageFields(objects.find(({ type }) => type === objectType)).find(({ key }) => key === referenceField)?.target;

// WHY: The public site never shows a member, a price, or a sale, so the API refuses these fields as columns.
export const siteFields = (object: ObjectEdit | undefined) =>
  (object?.fields ?? []).filter(({ kind, reference_target: target }) => kind !== "reference" || target === "program");

export const NO_MEMBER_FIELD = "none";

export const memberFields = (object: ObjectEdit | undefined) => pageFields(object).filter(({ target }) => target === "member");

export function newObject(): ObjectEdit {
  return { type: crypto.randomUUID(), name: "", fields: [{ ...newField(), label: "Name", required: true }], rules: [], actions: [], automations: [] };
}

const keepBusiness = ({ record_fields, decisions, sidebar }: Business): Business => ({
  ...(record_fields ? { record_fields } : {}),
  ...(decisions ? { decisions } : {}),
  ...(sidebar ? { sidebar } : {}),
});

function fitBusiness({ business, pages }: AppEdit): Business {
  const { sidebar } = business;
  if (!sidebar) return business;
  const slugs = new Set(pages.map(({ slug }) => slug));
  const groups = sidebar.groups
    .map((group) => ({ ...group, items: group.items.filter(({ app_page: page }) => page === undefined || slugs.has(page)) }))
    .filter(({ items }) => items.length > 0);
  const { sidebar: _old, ...others } = business;
  return groups.length ? { ...others, sidebar: { groups } } : others;
}

function recordObjects({ business }: Pick<AppEdit, "business">): ObjectEdit[] {
  return RECORD_KINDS.map(({ type, name, record, fields }) => {
    const added = record === "session" || record === "booking" ? [] : (business.record_fields?.[record] ?? []);
    const all = [...fields, ...added.map((field) => ({ ...field, highlight: false }))];
    return { type, name: `All ${name.toLowerCase()}s`, fields: editFields(all), rules: [], actions: [], automations: [] };
  });
}

export const blockObjects = (edit: Pick<AppEdit, "objects" | "business">): ObjectEdit[] => [...edit.objects, ...recordObjects(edit)];

export function newBlock(object: ObjectEdit | undefined): BlockEdit {
  return {
    key: crypto.randomUUID(),
    kind: "table",
    title: object?.name ?? "",
    objectType: object?.type ?? "",
    columns: object?.fields.slice(0, 4).map(({ key }) => key) ?? [],
    filter: NO_FILTER,
    draw: null,
  };
}

export const newPage = (object: ObjectEdit | undefined): PageEdit => ({
  key: crypto.randomUUID(),
  slug: null,
  title: "",
  blocks: [newBlock(object)],
});

export function newPanel(object: ObjectEdit): PanelEdit {
  const [reference] = pageFields(object);
  return {
    key: crypto.randomUUID(),
    title: object.name,
    objectType: object.type,
    referenceField: reference?.key ?? "",
    columns: object.fields.filter(({ key }) => key !== reference?.key).slice(0, 3).map(({ key }) => key),
  };
}

export function newSitePage(object: ObjectEdit | undefined): SitePageEdit {
  return {
    key: crypto.randomUUID(),
    slug: null,
    title: object?.name ?? "",
    objectType: object?.type ?? "",
    columns: siteFields(object).slice(0, 1).map(({ key }) => key),
    filter: NO_FILTER,
    memberField: NO_MEMBER_FIELD,
    memberColumns: [],
  };
}

export function editApp(manifest: Manifest | null, live: Manifest | null): AppEdit {
  if (!manifest) {
    const object = newObject();
    return { name: "", icon: "item", objects: [object], pages: [newPage(object)], panels: [], sitePages: [], code: "", business: {} };
  }
  const applied = new Set(live?.objects.flatMap(({ type, fields }) => fields.map(({ id }) => `${type}/${id}`)));
  return {
    name: manifest.name,
    icon: manifest.icon,
    objects: manifest.objects.map(({ type, name, fields, rules, actions, automations }) => ({
      type,
      name,
      ...editObjectLogic(
        { rules, actions, automations },
        editFields(fields.map((field) => ({ ...field, highlight: false }))).map(({ id, ...field }) =>
          id !== undefined && applied.has(`${type}/${id}`) ? { ...field, id } : field,
        ),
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
        draw: block.kind === "screen" ? block.draw : null,
        ...(block.kind === "screen" && block.reads ? { reads: block.reads } : {}),
      })),
    })),
    panels: PANEL_TARGETS.flatMap((target) => manifest[PANEL_PARTS[target]] ?? []).map((panel) => ({
      key: crypto.randomUUID(),
      title: panel.title,
      objectType: panel.object_type,
      referenceField: panel.reference_field,
      columns: panel.columns,
    })),
    sitePages: (manifest.site_pages ?? []).map((page) => ({
      key: page.slug,
      slug: page.slug,
      title: page.title,
      objectType: page.object_type,
      columns: page.columns,
      filter: page.filter ? filterKey(page.filter) : NO_FILTER,
      memberField: page.own_entries?.member_field ?? NO_MEMBER_FIELD,
      memberColumns: page.own_entries?.columns ?? [],
    })),
    code: manifest.code ?? "",
    business: keepBusiness(manifest),
  };
}

function editObjectLogic({ automations, ...logic }: Pick<Schemas["AppObject"], "rules" | "actions" | "automations">, fields: FieldDraft[]) {
  const edit = editLogic(logic);
  return { ...edit, fields, automations: editAutomations(automations, { actions: edit.actions, fields }) };
}

export function fitUses(edit: AppEdit): AppEdit {
  const objects = new Map(edit.objects.map((object) => [object.type, object]));
  const keep = (type: string, columns: string[]) =>
    columns.filter((column) => objects.get(type)?.fields.some(({ key }) => key === column));
  const keepPublic = (type: string, columns: string[]) =>
    columns.filter((column) => siteFields(objects.get(type)).some(({ key }) => key === column));
  return {
    ...edit,
    objects: edit.objects.map(fitLogic),
    pages: edit.pages.map((page) => ({
      ...page,
      blocks: page.blocks.map((block) => ({
        ...block,
        columns: findRecordKind(block.objectType) ? block.columns : keep(block.objectType, block.columns),
      })),
    })),
    panels: edit.panels.map((panel) => ({ ...panel, columns: keep(panel.objectType, panel.columns) })),
    sitePages: edit.sitePages.map((page) => ({
      ...page,
      columns: keepPublic(page.objectType, page.columns),
      memberColumns: keepPublic(page.objectType, page.memberColumns),
    })),
  };
}

function slugFor(title: string, fallback: string, taken: ReadonlySet<string>): string {
  const plain = title
    .normalize("NFKD")
    .replace(/\p{Mn}+/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, 50)
    .replace(/^-+|-+$/g, "");
  const base = plain || fallback;
  let slug = base;
  for (let n = 2; taken.has(slug); n += 1) slug = `${base}-${n}`;
  return slug;
}

export function appManifest(edit: AppEdit): Manifest {
  const slugs = new Set(edit.pages.flatMap(({ slug }) => slug ?? []));
  const siteSlugs = new Set(edit.sitePages.flatMap(({ slug }) => slug ?? []));
  // WHY: The code has one function per action and per screen, so their names are unique in the whole app.
  const names = new Set([
    ...edit.objects.flatMap(({ actions }) => actions.flatMap(({ id }) => id ?? [])),
    ...edit.pages.flatMap(({ blocks }) => blocks.flatMap(({ kind, draw }) => (kind === "screen" && draw ? [draw] : []))),
    ...(edit.business.decisions ?? []).map(({ id }) => id),
  ]);
  const newName = (label: string, fallback: string, taken: ReadonlySet<string> = new Set()) => {
    const name = slugFor(label, fallback, new Set([...names, ...taken]));
    names.add(name);
    return name;
  };
  const panelsOf = (target: PanelTarget) =>
    edit.panels
      .filter((panel) => (targetOf(edit, panel) ?? "member") === target)
      .map(({ title, objectType, referenceField, columns }) => ({
        title: title.trim(),
        object_type: objectType,
        reference_field: referenceField,
        columns,
      }));
  return {
    schema_version: 1,
    name: edit.name.trim(),
    icon: edit.icon,
    objects: edit.objects.map(({ type, name, fields, rules, actions, automations }) => ({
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
      ...logicManifest({ fields, rules, actions, automations }, (label, taken) => newName(label, "action", taken)),
    })),
    pages: edit.pages.map(({ slug: kept, title, blocks }) => {
      const slug = kept ?? slugFor(title, "page", slugs);
      slugs.add(slug);
      return {
        slug,
        title: title.trim(),
        blocks: blocks.map(({ kind, title: blockTitle, objectType, columns, filter: key, draw, reads }) => {
          const filter = readFilter(key);
          const shared = { title: blockTitle.trim(), object_type: objectType, ...(filter ? { filter } : {}) };
          if (kind === "screen") return { kind, ...shared, ...(reads ? { reads } : {}), draw: draw ?? newName(blockTitle, "screen") };
          return kind === "table" ? { kind, ...shared, columns } : { kind, ...shared };
        }),
      };
    }),
    member_panels: panelsOf("member"),
    ...(panelsOf("program").length ? { program_panels: panelsOf("program") } : {}),
    ...(panelsOf("sale").length ? { sale_panels: panelsOf("sale") } : {}),
    ...(edit.sitePages.length
      ? {
          site_pages: edit.sitePages.map(({ slug: kept, title, objectType, columns, filter: key, memberField, memberColumns }) => {
            const slug = kept ?? slugFor(title, "page", siteSlugs);
            siteSlugs.add(slug);
            const filter = readFilter(key);
            return {
              slug,
              title: title.trim(),
              object_type: objectType,
              columns,
              ...(filter ? { filter } : {}),
              ...(memberField === NO_MEMBER_FIELD ? {} : { own_entries: { member_field: memberField, columns: memberColumns } }),
            };
          }),
        }
      : {}),
    ...fitBusiness(edit),
    ...(edit.code.trim() ? { code: edit.code } : {}),
  };
}

export type EditorPart = "objects" | "rules" | "actions" | "automations" | "code" | "pages" | "panels" | "site";

export const fieldProblemKey = (type: string, field: string) => `${type}/${field}`;

export function appProblems(edit: AppEdit): Record<EditorPart | "app", Record<string, string>> {
  const app: Record<string, string> = {};
  const objects: Record<string, string> = {};
  const rules: Record<string, string> = {};
  const actions: Record<string, string> = {};
  const automations: Record<string, string> = {};
  const code: Record<string, string> = {};
  const pages: Record<string, string> = {};
  const panels: Record<string, string> = {};
  const site: Record<string, string> = {};
  if (!edit.name.trim()) app.name = "Enter a name, for example Locker rentals";
  for (const object of edit.objects) {
    if (!object.name.trim()) objects[object.type] = "Enter a name, for example Locker";
    else if (!object.fields.some(({ kind }) => kind === "text")) objects[object.type] = "Add a short text field to name each entry";
    for (const [field, problem] of Object.entries(fieldProblems(object.fields, "Enter a field name"))) {
      objects[fieldProblemKey(object.type, field)] = problem;
    }
    for (const rule of object.rules) {
      const problem = ruleProblem(object, rule);
      if (problem) rules[rule.key] = problem;
    }
    for (const action of object.actions) {
      const problem = actionProblem(object, action);
      if (problem) actions[action.key] = problem;
    }
    for (const automation of object.automations) {
      const problem = automationProblem(object, automation);
      if (problem) automations[automation.key] = problem;
    }
  }
  for (const page of edit.pages) {
    if (!page.title.trim()) pages[page.key] = "Enter a page name";
    for (const block of page.blocks) {
      const object = blockObjects(edit).find(({ type }) => type === block.objectType);
      if (!block.title.trim()) pages[block.key] = "Enter a title";
      else if (!object) pages[block.key] = "Choose an object";
      else if (!filterOptions(object).some(({ value }) => value === block.filter)) pages[block.key] = "Choose which entries to show";
      else if (block.kind === "table" && block.columns.length === 0) pages[block.key] = "Choose at least one column";
    }
  }
  const shown = { member: 0, program: 0, sale: 0 };
  for (const panel of edit.panels) {
    const target = targetOf(edit, panel);
    if (target) shown[target] += 1;
    if (!panel.title.trim()) panels[panel.key] = "Enter a title";
    else if (!target) panels[panel.key] = "Choose an object with a Member, Program, or Sale field";
    else if (shown[target] > MAX_PANELS) panels[panel.key] = `Show at most ${MAX_PANELS} sections on the ${target} page`;
    else if (panel.columns.length === 0) panels[panel.key] = "Choose at least one column";
  }
  for (const page of edit.sitePages) {
    const object = edit.objects.find(({ type }) => type === page.objectType);
    const shows = page.memberField !== NO_MEMBER_FIELD;
    if (!page.title.trim()) site[page.key] = "Enter a page name";
    else if (!object) site[page.key] = "Choose an object";
    else if (!filterOptions(object).some(({ value }) => value === page.filter)) site[page.key] = "Choose which entries to show";
    else if (page.columns.length === 0) site[page.key] = "Choose at least one column";
    else if (shows && !memberFields(object).some(({ key }) => key === page.memberField)) site[page.key] = "Choose a Member field";
    else if (shows && page.memberColumns.length === 0) site[page.key] = "Choose at least one column for the member";
  }
  const runsCode =
    edit.objects.some(({ actions: list }) => list.some(({ codeSets }) => codeSets.length > 0)) ||
    edit.pages.some(({ blocks }) => blocks.some(({ kind }) => kind === "screen")) ||
    (edit.business.decisions ?? []).length > 0;
  if (runsCode && !edit.code.trim()) code.code = "Enter the code that the app runs";
  if (!runsCode && edit.code.trim()) code.code = "Use the code in an action or a screen, or remove the code";
  return { app, objects, rules, actions, automations, code, pages, panels, site };
}

const PART_NAME: Record<string, string> = {
  objects: "object",
  fields: "field",
  rules: "rule",
  actions: "action",
  automations: "automation",
  pages: "page",
  blocks: "block",
  member_panels: "member section",
  program_panels: "program section",
  sale_panels: "sale section",
  site_pages: "public page",
  member: "member field",
  program: "program field",
  sale: "sale field",
  decisions: "check",
  groups: "sidebar group",
  items: "item",
  updates: "update",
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

export const askedFields = (fields: readonly Schemas["FormField"][], { asks }: Pick<Schemas["AppAction"], "asks">) =>
  asks.flatMap((id) => {
    const field = fields.find((candidate) => candidate.id === id);
    return field ? [{ ...field, required: field.required || field.kind !== "checkbox" }] : [];
  });

export function brokenRuleText(fields: readonly Schemas["FormField"][], details: Record<string, string[]> | undefined): string | undefined {
  const texts = Object.entries(details ?? {}).flatMap(([id, [problem]]) => {
    const field = fields.find((candidate) => candidate.id === id);
    return field && problem ? [`${field.label} ${problem}.`] : [];
  });
  return texts.length ? texts.join(" ") : undefined;
}

const CHARACTER_WIDTH = 8;
const BUTTON_PADDING = 28;

export function actionsWidth({ actions, entries }: Pick<Schemas["AppTable"], "actions" | "entries">): string {
  const widths = entries.map(({ available_actions }) =>
    actions
      .filter(({ id }) => available_actions.includes(id))
      .reduce((total, { label }) => total + label.length * CHARACTER_WIDTH + BUTTON_PADDING, 0),
  );
  return `${Math.max(0, ...widths)}px`;
}
