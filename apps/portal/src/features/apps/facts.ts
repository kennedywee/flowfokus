import { RECORD_KINDS, type Schemas } from "@flowfokus/api";
import type { IconName } from "@/components/ui/icon";
import type { FieldDraft } from "../forms/facts";
import { editFields, fieldProblems, newField } from "../forms/facts";
import {
  type BusinessEdit,
  businessManifest,
  checkProblems,
  editBusiness,
  type FieldRecord,
  fitBusiness,
  NO_BUSINESS,
  readFields,
  recordFieldProblems,
  writeFields,
} from "./business";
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
  readSet,
  type RuleEdit,
  ruleProblem,
  setKey,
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

export const BLOCK_LABEL: Record<Schemas["AppBlock"]["kind"], string> = { metric: "Count", table: "Table", screen: "Screen", view: "Custom screen" };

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
  view?: string;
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
  view?: string;
  reads?: Schemas["AppRead"][];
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
  memberActions: string[];
  request: RequestEdit;
  view?: string | undefined;
}

export interface RequestEdit {
  label: string;
  asks: string[];
  sets: string[];
}

const NO_REQUEST: RequestEdit = { label: "", asks: [], sets: [] };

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
  business: BusinessEdit;
  look?: Manifest["look"];
  views?: Manifest["views"];
}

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

const targetOf = (edit: AppEdit, { objectType, referenceField }: PanelEdit) =>
  pageFields(blockObjects(edit).find(({ type }) => type === objectType)).find(({ key }) => key === referenceField)?.target;

// WHY: The public site never shows a member, a price, or a sale, so the API refuses these fields as columns.
export const siteFields = (object: ObjectEdit | undefined) =>
  (object?.fields ?? []).filter(({ kind, reference_target: target }) => kind !== "reference" || target === "program");

export const NO_MEMBER_FIELD = "none";

export const memberFields = (object: ObjectEdit | undefined) => pageFields(object).filter(({ target }) => target === "member");

// WHY: The API refuses the other fields, because a member could choose a record, or write text that everyone reads.
export function memberAsks({ objects, sitePages }: Pick<AppEdit, "objects" | "sitePages">, type: string): FieldDraft[] {
  const shown = new Set(sitePages.flatMap(({ objectType, columns }) => (objectType === type ? columns : [])));
  const fields = objects.find((candidate) => candidate.type === type)?.fields ?? [];
  return fields.filter(({ key, kind }) => kind !== "reference" && !((kind === "text" || kind === "long_text") && shown.has(key)));
}

// WHY: The API also refuses actions that sell, run code, or change another record.
export function memberActions(edit: Pick<AppEdit, "objects" | "sitePages">, type: string): ActionEdit[] {
  const object = edit.objects.find((candidate) => candidate.type === type);
  const open = new Set(memberAsks(edit, type).map(({ key }) => key));
  return (object?.actions ?? []).filter(
    ({ asks, codeSets, sale, updates = [] }) => !sale && codeSets.length + updates.length === 0 && asks.every((field) => open.has(field)),
  );
}

function requestProblem(edit: AppEdit, { objectType, memberField, request }: SitePageEdit): string | null {
  if (!request.label.trim()) return null;
  const object = edit.objects.find(({ type }) => type === objectType);
  const nameOf = (key: string) => object?.fields.find((field) => field.key === key)?.label.trim() || "a field";
  const open = new Set(memberAsks(edit, objectType).map(({ key }) => key));
  const refused = request.asks.find((key) => !open.has(key));
  if (refused) return `Members cannot fill in ${nameOf(refused)}`;
  const sets = request.sets.map(readSet);
  const twice = sets.find(({ field }) => field === memberField || request.asks.includes(field));
  if (twice) return `Choose ${nameOf(twice.field)} once in the request`;
  const filled = new Set([memberField, ...request.asks, ...sets.flatMap(({ field, value }) => (value === null ? [] : [field]))]);
  const empty = object?.fields.find(({ key, required }) => required && !filled.has(key));
  return empty ? `The request needs a value for ${nameOf(empty.key)}` : null;
}

export function newObject(): ObjectEdit {
  return { type: crypto.randomUUID(), name: "", fields: [{ ...newField(), label: "Name", required: true }], rules: [], actions: [], automations: [] };
}

function recordObjects({ business }: Pick<AppEdit, "business">): ObjectEdit[] {
  return RECORD_KINDS.map(({ type, name, record, fields }) => {
    const added = record === "session" || record === "booking" ? [] : business.recordFields[record];
    return { type, name: `All ${name.toLowerCase()}s`, fields: [...editFields(fields), ...added], rules: [], actions: [], automations: [] };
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
    memberActions: [],
    request: NO_REQUEST,
    // WHY: A view reads the fields of one object, so a page that shows another object starts without one.
    view: undefined,
  };
}

export function editApp(manifest: Manifest | null, live: Manifest | null): AppEdit {
  if (!manifest) {
    const object = newObject();
    return { name: "", icon: "item", objects: [object], pages: [newPage(object)], panels: [], sitePages: [], code: "", business: NO_BUSINESS };
  }
  const applied = new Set(live?.objects.flatMap(({ type, fields }) => fields.map(({ id }) => `${type}/${id}`)));
  const objects = manifest.objects.map(({ type, name, fields, rules, actions, automations }) => ({
    type,
    name,
    ...editObjectLogic({ rules, actions, automations }, readFields(fields, (id) => applied.has(`${type}/${id}`))),
  }));
  return {
    name: manifest.name,
    icon: manifest.icon,
    objects,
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
        ...(block.kind === "view" ? { view: block.view } : {}),
        ...("reads" in block && block.reads ? { reads: block.reads } : {}),
      })),
    })),
    panels: PANEL_TARGETS.flatMap((target) => manifest[PANEL_PARTS[target]] ?? []).map((panel) => ({
      key: crypto.randomUUID(),
      title: panel.title,
      objectType: panel.object_type,
      referenceField: panel.reference_field,
      columns: panel.columns,
      ...(panel.view ? { view: panel.view } : {}),
      ...(panel.reads ? { reads: panel.reads } : {}),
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
      memberActions: (objects.find(({ type }) => type === page.object_type)?.actions ?? []).flatMap(({ id, key }) =>
        id && page.own_entries?.actions?.includes(id) ? [key] : [],
      ),
      request: page.own_entries?.request ? { ...page.own_entries.request, sets: page.own_entries.request.sets.map(setKey) } : NO_REQUEST,
      ...(page.view ? { view: page.view } : {}),
    })),
    code: manifest.code ?? "",
    business: editBusiness(manifest, live),
    look: manifest.look,
    views: manifest.views,
  };
}

function editObjectLogic({ automations, ...logic }: Pick<Schemas["AppObject"], "rules" | "actions" | "automations">, fields: FieldDraft[]) {
  const edit = editLogic(logic);
  return { ...edit, fields, automations: editAutomations(automations, { actions: edit.actions, fields }) };
}

function fitUpdates(object: ObjectEdit, { recordFields }: BusinessEdit): ObjectEdit {
  const targets = new Map(object.fields.map(({ key, reference_target: target }) => [key, target]));
  const isKept = ({ record, field }: Schemas["AppActionUpdate"]) => {
    const target = targets.get(record);
    return target !== undefined && target !== "price" && recordFields[target satisfies FieldRecord].some(({ key }) => key === field);
  };
  return { ...object, actions: object.actions.map((action) => (action.updates ? { ...action, updates: action.updates.filter(isKept) } : action)) };
}

export function fitUses(edit: AppEdit): AppEdit {
  const objects = new Map(blockObjects(edit).map((object) => [object.type, object]));
  const keep = (type: string, columns: string[]) =>
    columns.filter((column) => objects.get(type)?.fields.some(({ key }) => key === column));
  const keepPublic = (type: string, columns: string[]) =>
    columns.filter((column) => siteFields(objects.get(type)).some(({ key }) => key === column));
  return {
    ...edit,
    objects: edit.objects.map((object) => fitUpdates(fitLogic(object), edit.business)),
    pages: edit.pages.map((page) => ({
      ...page,
      blocks: page.blocks.map((block) => ({
        ...block,
        columns: keep(block.objectType, block.columns),
      })),
    })),
    panels: edit.panels.map((panel) => ({ ...panel, columns: keep(panel.objectType, panel.columns) })),
    sitePages: edit.sitePages.map((page) => ({
      ...page,
      columns: keepPublic(page.objectType, page.columns),
      memberColumns: keepPublic(page.objectType, page.memberColumns),
      memberActions: page.memberActions.filter((key) => objects.get(page.objectType)?.actions.some((action) => action.key === key)),
      request: {
        ...page.request,
        asks: keep(page.objectType, page.request.asks),
        sets: page.request.sets.filter((key) => keep(page.objectType, [readSet(key).field]).length),
      },
    })),
    business: fitBusiness(edit.business, edit.objects, edit.pages),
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
    ...edit.business.checks.flatMap(({ id }) => id ?? []),
  ]);
  const pageSlugs = new Map<string, string>();
  const newName = (label: string, fallback: string, taken: ReadonlySet<string> = new Set()) => {
    const name = slugFor(label, fallback, new Set([...names, ...taken]));
    names.add(name);
    return name;
  };
  const panelsOf = (target: PanelTarget) =>
    edit.panels
      .filter((panel) => (targetOf(edit, panel) ?? "member") === target)
      .map(({ title, objectType, referenceField, columns, view, reads }) => ({
        title: title.trim(),
        object_type: objectType,
        reference_field: referenceField,
        columns,
        ...(view ? { view } : {}),
        ...(reads ? { reads } : {}),
      }));
  const objects = edit.objects.map(({ type, name, fields, rules, actions, automations }) => ({
    type,
    name: name.trim(),
    fields: writeFields(fields),
    ...logicManifest({ fields, rules, actions, automations }, (label, taken) => newName(label, "action", taken)),
  }));
  const actionIds = new Map(
    edit.objects.flatMap(({ actions }, index) => actions.map(({ key }, position) => [key, objects[index]?.actions?.[position]?.id ?? ""] as const)),
  );
  const shownViews = new Set([
    ...edit.pages.flatMap(({ blocks }) => blocks.flatMap(({ kind, view }) => (kind === "view" && view ? [view] : []))),
    ...edit.panels.flatMap(({ view }) => view ?? []),
    ...edit.sitePages.flatMap(({ view }) => view ?? []),
  ]);
  const views = (edit.views ?? []).filter(({ id }) => shownViews.has(id));
  return {
    schema_version: 1,
    name: edit.name.trim(),
    icon: edit.icon,
    objects,
    pages: edit.pages.map(({ key, slug: kept, title, blocks }) => {
      const slug = kept ?? slugFor(title, "page", slugs);
      slugs.add(slug);
      pageSlugs.set(key, slug);
      return {
        slug,
        title: title.trim(),
        blocks: blocks.map(({ kind, title: blockTitle, objectType, columns, filter: key, draw, view, reads }) => {
          const filter = readFilter(key);
          const shared = { title: blockTitle.trim(), object_type: objectType, ...(filter ? { filter } : {}) };
          if (kind === "screen") return { kind, ...shared, ...(reads ? { reads } : {}), draw: draw ?? newName(blockTitle, "screen") };
          if (kind === "view" && view) return { kind, ...shared, ...(reads ? { reads } : {}), view };
          return kind === "table" ? { kind, ...shared, columns } : { kind: "metric", ...shared };
        }),
      };
    }),
    member_panels: panelsOf("member"),
    ...(panelsOf("program").length ? { program_panels: panelsOf("program") } : {}),
    ...(panelsOf("sale").length ? { sale_panels: panelsOf("sale") } : {}),
    ...(edit.sitePages.length
      ? {
          site_pages: edit.sitePages.map(({ slug: kept, title, objectType, columns, filter: key, memberField, memberColumns, memberActions: offered, request, view }) => {
            const slug = kept ?? slugFor(title, "page", siteSlugs);
            siteSlugs.add(slug);
            const filter = readFilter(key);
            const actions = offered.flatMap((action) => actionIds.get(action) || []);
            const own = {
              member_field: memberField,
              columns: memberColumns,
              ...(actions.length ? { actions } : {}),
              ...(request.label.trim() ? { request: { label: request.label.trim(), asks: request.asks, sets: request.sets.map(readSet) } } : {}),
            };
            return {
              slug,
              title: title.trim(),
              object_type: objectType,
              columns,
              ...(filter ? { filter } : {}),
              ...(view ? { view } : {}),
              ...(memberField === NO_MEMBER_FIELD ? {} : { own_entries: own }),
            };
          }),
        }
      : {}),
    ...businessManifest(edit.business, { pageSlugs, nameCheck: (label) => newName(label, "check") }),
    ...(edit.look && edit.business.sidebar.length ? { look: edit.look } : {}),
    ...(edit.code.trim() ? { code: edit.code } : {}),
    ...(views.length ? { views } : {}),
  };
}

export type EditorPart = "objects" | "rules" | "actions" | "automations" | "checks" | "code" | "pages" | "panels" | "sidebar" | "site";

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
  for (const [field, problem] of recordFieldProblems(edit.business)) objects[field] = problem;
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
    else if (page.columns.length === 0 && !shows) site[page.key] = "Choose at least one column";
    else if (shows && !memberFields(object).some(({ key }) => key === page.memberField)) site[page.key] = "Choose a Member field";
    else if (shows && page.memberColumns.length === 0) site[page.key] = "Choose at least one column for the member";
    else if (shows) {
      const allowed = new Set(memberActions(edit, page.objectType).map(({ key }) => key));
      const refused = object.actions.find(({ key }) => page.memberActions.includes(key) && !allowed.has(key));
      const problem = refused ? `Members cannot use ${refused.label}` : requestProblem(edit, page);
      if (problem) site[page.key] = problem;
    }
  }
  const runsCode =
    edit.objects.some(({ actions: list }) => list.some(({ codeSets }) => codeSets.length > 0)) ||
    edit.pages.some(({ blocks }) => blocks.some(({ kind }) => kind === "screen")) ||
    edit.business.checks.length > 0;
  if (runsCode && !edit.code.trim()) code.code = "Enter the code that the app runs";
  if (!runsCode && edit.code.trim()) code.code = "Use the code in an action, a screen, or a check, or remove the code";
  return { app, objects, rules, actions, automations, checks: checkProblems(edit.business.checks), code, pages, panels, sidebar: {}, site };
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
  views: "custom screen",
};

export function appErrorText(details: Record<string, string[]> | undefined): string | undefined {
  const [found] = Object.entries(details ?? {});
  const message = found?.[1][0];
  if (!found || !message) return undefined;
  if (found[0] === "sidebar") return `The sidebar ${message}.`;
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
