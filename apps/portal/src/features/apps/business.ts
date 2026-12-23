import { type ArrangedSection, arrangeSections, RECORD_KINDS, type Schemas } from "@flowfokus/api";
import { PAGES } from "../../lib/pages";
import { editFields, type FieldDraft, fieldProblems, hasOptions, optionLines } from "../forms/facts";
import type { ObjectEdit, PageEdit } from "./facts";

type Manifest = Schemas["AppManifest"];
type Read = Schemas["AppRead"];
type SidebarItem = Schemas["AppSidebarItem"];

export const RECORDS = ["member", "program", "sale"] as const;
export type FieldRecord = (typeof RECORDS)[number];
export const RECORD_FIELDS_LABEL: Record<FieldRecord, string> = { member: "Member fields", program: "Program fields", sale: "Sale fields" };
export const ASKED_LINE: Record<"booking" | "sale", string> = { booking: "Before a booking", sale: "Before a sale" };

export interface CheckEdit {
  key: string;
  id: string | null;
  label: string;
  asked: Schemas["AppDecision"]["asked"];
  reads: Read[];
}

export interface SidebarItemEdit {
  key: string;
  page: string;
  label: string;
}

export interface SidebarGroupEdit {
  key: string;
  label: string;
  items: SidebarItemEdit[];
}

export interface BusinessEdit {
  recordFields: Record<FieldRecord, FieldDraft[]>;
  checks: CheckEdit[];
  sidebar: SidebarGroupEdit[];
  recordPages: Record<FieldRecord, ArrangedSection[]>;
}

const editPages = (layouts: Schemas["AppRecordPages"] | undefined): BusinessEdit["recordPages"] => ({
  member: arrangeSections("member", layouts),
  program: arrangeSections("program", layouts),
  sale: arrangeSections("sale", layouts),
});

export const NO_BUSINESS: BusinessEdit = {
  recordFields: { member: [], program: [], sale: [] },
  checks: [],
  sidebar: [],
  recordPages: editPages(undefined),
};

export const RECORD_PAGE_LABEL: Record<FieldRecord, string> = { member: "Member page", program: "Program page", sale: "Sale page" };

const placesOf = (sections: readonly ArrangedSection[]) => sections.map(({ id, hidden }) => ({ section: id, ...(hidden ? { hidden } : {}) }));
const isArranged = (record: FieldRecord, sections: readonly ArrangedSection[]) =>
  JSON.stringify(placesOf(sections)) !== JSON.stringify(placesOf(NO_BUSINESS.recordPages[record]));

export function arrangedPages(layouts: Schemas["AppRecordPages"] | undefined): FieldRecord[] {
  const pages = editPages(layouts);
  return RECORDS.filter((record) => isArranged(record, pages[record]));
}

export const hasBusiness = ({ recordFields, checks, sidebar }: BusinessEdit) =>
  checks.length + sidebar.length + Object.values(recordFields).flat().length > 0;

export const recordType = (record: FieldRecord) => `$${record}s`;
const builtInPage = (page: string) => `page:${page}`;
const appPage = (key: string) => `app:${key}`;
export const isBuiltIn = (page: string) => page.startsWith(builtInPage(""));

export const writeFields = (fields: readonly FieldDraft[]): Schemas["AppField"][] =>
  fields.map(({ key, label, kind, required, options, reference_target }) => ({
    id: key,
    label: label.trim(),
    kind,
    required,
    options: hasOptions(kind) ? optionLines(options) : [],
    ...(kind === "reference" && reference_target ? { reference_target } : {}),
  }));

// WHY: A field that was live keeps its kind forever, so only those have an `id`, which locks the kind.
export const readFields = (fields: readonly Schemas["AppField"][], isLive: (id: string) => boolean): FieldDraft[] =>
  editFields(fields.map((field) => ({ ...field, highlight: false }))).map(({ id, ...field }) => (id !== undefined && isLive(id) ? { ...field, id } : field));

export function editBusiness({ record_fields: added = {}, decisions = [], sidebar, record_pages: layouts }: Manifest, live: Manifest | null): BusinessEdit {
  const fieldsOf = (record: FieldRecord) => {
    const applied = new Set(live?.record_fields?.[record]?.map(({ id }) => id));
    return readFields(added[record] ?? [], (id) => applied.has(id));
  };
  return {
    recordFields: { member: fieldsOf("member"), program: fieldsOf("program"), sale: fieldsOf("sale") },
    checks: decisions.map((decision) => ({ ...decision, key: decision.id })),
    sidebar: (sidebar?.groups ?? []).map(({ label = "", items }) => ({
      key: crypto.randomUUID(),
      label,
      items: items.map((item) => ({
        key: crypto.randomUUID(),
        page: item.app_page === undefined ? builtInPage(item.page ?? "") : appPage(item.app_page),
        label: item.label ?? "",
      })),
    })),
    recordPages: editPages(layouts),
  };
}

function writeItem({ page, label }: SidebarItemEdit, slugs: ReadonlyMap<string, string>): SidebarItem[] {
  const name = label.trim();
  if (isBuiltIn(page)) return [{ page: page.slice(builtInPage("").length) as NonNullable<SidebarItem["page"]>, ...(name ? { label: name } : {}) }];
  const slug = slugs.get(page.slice(appPage("").length));
  return slug ? [{ app_page: slug }] : [];
}

export function businessManifest(
  { recordFields, checks, sidebar, recordPages }: BusinessEdit,
  { pageSlugs, nameCheck }: { pageSlugs: ReadonlyMap<string, string>; nameCheck: (label: string) => string },
): Pick<Manifest, "record_fields" | "decisions" | "sidebar" | "record_pages"> {
  const added = RECORDS.filter((record) => recordFields[record].length > 0);
  const groups = sidebar.map(({ label, items }) => ({
    ...(label.trim() ? { label: label.trim() } : {}),
    items: items.flatMap((item) => writeItem(item, pageSlugs)),
  }));
  const arranged = groups.length ? RECORDS.filter((record) => isArranged(record, recordPages[record])) : [];
  return {
    ...(added.length ? { record_fields: Object.fromEntries(added.map((record) => [record, writeFields(recordFields[record])])) } : {}),
    ...(checks.length ? { decisions: checks.map(({ id, label, asked, reads }) => ({ id: id ?? nameCheck(label), label: label.trim(), asked, reads })) } : {}),
    ...(groups.length ? { sidebar: { groups } } : {}),
    ...(arranged.length ? { record_pages: Object.fromEntries(arranged.map((record) => [record, placesOf(recordPages[record])])) } : {}),
  };
}

export function fitBusiness({ sidebar, checks, ...business }: BusinessEdit, objects: readonly ObjectEdit[], pages: readonly PageEdit[]): BusinessEdit {
  const own = new Set(pages.map(({ key }) => appPage(key)));
  const types = new Set([...objects.map(({ type }) => type), ...RECORD_KINDS.map(({ type }) => type)]);
  return {
    ...business,
    checks: checks.map((check) => ({ ...check, reads: check.reads.filter(({ object_type: type }) => types.has(type)) })),
    sidebar: sidebar
      .map((group) => ({ ...group, items: group.items.filter(({ page }) => isBuiltIn(page) || own.has(page)) }))
      .filter(({ items }) => items.length > 0),
  };
}

export const newCheck = (): CheckEdit => ({ key: crypto.randomUUID(), id: null, label: "", asked: "booking", reads: [] });

export function chooseReads(before: readonly Read[], types: readonly string[], objects: readonly ObjectEdit[]): Read[] {
  const reads: Read[] = [];
  for (const type of types) {
    const kept = before.find(({ object_type: held }) => held === type);
    const name = type.startsWith("$") ? type.slice(1) : (objects.find((object) => object.type === type)?.name ?? "");
    const plain = name.normalize("NFKD").replace(/\p{Mn}+/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^[^a-z]+|_+$/g, "").slice(0, 30);
    const base = plain || "entries";
    const taken = new Set([...before, ...reads].map(({ as }) => as));
    let as = base;
    for (let n = 2; taken.has(as); n += 1) as = `${base}_${n}`;
    reads.push(kept ?? { as, object_type: type });
  }
  return reads;
}

type Choice = { value: string; label: string };

export const sidebarPages = (pages: readonly PageEdit[]): Choice[] => [
  ...pages.map(({ key, title }, index) => ({ value: appPage(key), label: title.trim() || `Page ${index + 1}` })),
  ...PAGES.map(({ path, label }) => ({ value: builtInPage(path.slice(1)), label })),
];

const newItem = (page: string): SidebarItemEdit => ({ key: crypto.randomUUID(), page, label: "" });

export function unusedPages(sidebar: readonly SidebarGroupEdit[], pages: readonly PageEdit[]): Choice[] {
  const used = new Set(sidebar.flatMap(({ items }) => items.map(({ page }) => page)));
  return sidebarPages(pages).filter(({ value }) => !used.has(value));
}

export function addItem(items: readonly SidebarItemEdit[], unused: readonly Choice[]): SidebarItemEdit[] {
  const [next] = unused;
  return next ? [...items, newItem(next.value)] : [...items];
}

// WHY: A first sidebar starts as the usual one, so nobody loses a page that they did not take out.
export function startSidebar(pages: readonly PageEdit[]): SidebarGroupEdit[] {
  const usual = (group: string) => PAGES.filter((page) => page.group === group).map(({ path }) => builtInPage(path.slice(1)));
  return [
    { label: "", pages: [...usual("Desk"), ...pages.map(({ key }) => appPage(key))] },
    { label: "Catalog", pages: usual("Catalog") },
    { label: "Customize", pages: usual("Customize") },
  ].flatMap(({ label, pages: shown }) => (shown.length ? [{ key: crypto.randomUUID(), label, items: shown.map(newItem) }] : []));
}

export const checkProblems = (checks: readonly CheckEdit[]): Record<string, string> =>
  Object.fromEntries(checks.flatMap(({ key, label }) => (label.trim() ? [] : [[key, "Enter a name, for example Playing rights"]])));

export const recordFieldProblems = ({ recordFields }: BusinessEdit): [string, string][] =>
  RECORDS.flatMap((record) =>
    Object.entries(fieldProblems(recordFields[record], "Enter a field name")).map(([key, problem]): [string, string] => [`${recordType(record)}/${key}`, problem]),
  );
