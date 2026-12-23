import type { Schemas } from "@flowfokus/api";
import { automationName } from "./automationList";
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

const RECORD_LINE = { member: "Member fields", program: "Program fields", sale: "Sale fields" } as const;
const ASKED_LINE = { booking: "Before a booking", sale: "Before a sale" } as const;

export function businessOutline({ record_fields: added = {}, decisions = [], sidebar }: Schemas["AppManifest"], pageName: (item: Schemas["AppSidebarItem"]) => string) {
  const fields = (["member", "program", "sale"] as const).map((record) => ({ label: RECORD_LINE[record], names: (added[record] ?? []).map(({ label }) => label) }));
  const checks = (["booking", "sale"] as const).map((asked) => ({
    label: ASKED_LINE[asked],
    names: decisions.filter((decision) => decision.asked === asked).map(({ label }) => label),
  }));
  const pages = { label: "Sidebar", names: (sidebar?.groups ?? []).flatMap(({ items }) => items.map(pageName)) };
  return [...fields, ...checks, pages].flatMap(({ label, names }) => (names.length ? [{ label, text: names.join(", ") }] : []));
}
