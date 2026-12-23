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
