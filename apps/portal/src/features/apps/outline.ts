import type { Schemas } from "@flowfokus/api";
import { automationName } from "./automationList";
import { arrangedPages, ASKED_LINE, RECORD_FIELDS_LABEL, RECORD_PAGE_LABEL, RECORDS } from "./business";
import type { EditorPart } from "./facts";

type Item = Schemas["AppObject"];

export interface OutlineLine {
  part: EditorPart;
  label: string;
  text: string;
}

function ruleText({ fields }: Item, rule: Schemas["AppRule"]): string {
  const label = (id: string) => fields.find((field) => field.id === id)?.label ?? id;
  if (rule.kind === "unique") return `${label(rule.field)} is unique`;
  const { field, value } = rule.when;
  const shown = typeof value === "string" ? value : value ? "Yes" : "No";
  return `${label(rule.field)} is needed if ${label(field)} is ${shown}`;
}

export function outline(object: Item): OutlineLine[] {
  const { fields, rules = [], actions = [], automations = [] } = object;
  const line = (part: EditorPart, label: string, names: string[]) => ({ part, label, text: names.join(", ") || "None" });
  return [
    line("objects", "Fields", fields.map(({ label }) => label)),
    line("rules", "Rules", rules.map((rule) => ruleText(object, rule))),
    line("actions", "Actions", actions.map(({ label }) => label)),
    line("automations", "Automations", automations.map((automation) => automationName(object, automation))),
  ];
}


export function businessOutline({ record_fields: added = {}, decisions = [], sidebar, record_pages: layouts }: Schemas["AppManifest"], pageName: (item: Schemas["AppSidebarItem"]) => string): OutlineLine[] {
  const fields = RECORDS.map((record) => ({ part: "objects" as const, label: RECORD_FIELDS_LABEL[record], names: (added[record] ?? []).map(({ label }) => label) }));
  const checks = (["booking", "sale"] as const).map((asked) => ({
    part: "checks" as const,
    label: ASKED_LINE[asked],
    names: decisions.filter((decision) => decision.asked === asked).map(({ label }) => label),
  }));
  const pages = { part: "sidebar" as const, label: "Sidebar", names: (sidebar?.groups ?? []).flatMap(({ items }) => items.map(pageName)) };
  const arranged = { part: "sidebar" as const, label: "Arranged", names: arrangedPages(layouts).map((record) => RECORD_PAGE_LABEL[record]) };
  return [...fields, ...checks, pages, arranged].flatMap(({ part, label, names }) => (names.length ? [{ part, label, text: names.join(", ") }] : []));
}
