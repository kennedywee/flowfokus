import type { Schemas } from "@flowfokus/api";
import type { ObjectEdit } from "./facts";

type Start = Schemas["AppStart"];
type Actions = Pick<ObjectEdit, "actions">;
type Fields = Pick<ObjectEdit, "fields">;

export interface AutomationEdit {
  key: string;
  id: string | null;
  start: string;
  days: string;
  action: string;
}

const SAVES = { added: "An entry is added", changed: "An entry is changed" } as const;
const isSave = (start: string): start is keyof typeof SAVES => start in SAVES;
const DAYS = [-30, -14, -7, -3, -1, 0, 1, 3, 7, 14, 30, 90, 180, 365];
const dateKey = (field: string) => `date/${field}`;

export const startOptions = ({ fields }: Fields): { value: string; label: string }[] => [
  ...fields.flatMap(({ key, kind, label }, index) =>
    kind === "date" ? { value: dateKey(key), label: label.trim() || `Field ${index + 1}` } : [],
  ),
  ...Object.entries(SAVES).map(([value, label]) => ({ value, label })),
];

export const isDated = (object: Fields, { start }: Pick<AutomationEdit, "start">) =>
  !isSave(start) && startOptions(object).some(({ value }) => value === start);

export function dayText(days: number): string {
  if (days === 0) return "On the day";
  const count = Math.abs(days);
  return `${count} ${count === 1 ? "day" : "days"} ${days > 0 ? "after" : "before"}`;
}

export const dayOptions = (chosen: string): { value: string; label: string }[] =>
  [...new Set([...DAYS, Number(chosen)])].sort((a, b) => a - b).map((days) => ({ value: String(days), label: dayText(days) }));

export const automaticActions = ({ actions }: Actions): { value: string; label: string }[] =>
  actions
    .filter(({ asks, codeSets, updates = [], sale, label }) => asks.length + codeSets.length + updates.length === 0 && !sale && label.trim())
    .map(({ key, label }) => ({ value: key, label }));

export const newAutomation = (object: Fields & Actions): AutomationEdit => ({
  key: crypto.randomUUID(),
  id: null,
  start: startOptions(object)[0]?.value ?? "",
  days: "1",
  action: automaticActions(object)[0]?.value ?? "",
});

export const editAutomations = (
  automations: readonly Schemas["AppAutomation"][] = [],
  actions: Actions["actions"],
): AutomationEdit[] =>
  automations.map(({ id, start, action }) => ({
    key: crypto.randomUUID(),
    id,
    start: start.kind === "date" ? dateKey(start.field) : start.kind,
    days: start.kind === "date" ? String(start.days) : "1",
    action: actions.find((candidate) => candidate.id === action)?.key ?? "",
  }));

const readStart = ({ start, days }: AutomationEdit): Start =>
  isSave(start) ? { kind: start } : { kind: "date", field: start.slice(dateKey("").length), days: Number(days) };

export function automationManifest(
  automations: readonly AutomationEdit[],
  actionIds: ReadonlyMap<string, string>,
  slugFor: (label: string, taken: ReadonlySet<string>) => string,
): Schemas["AppAutomation"][] {
  const taken = new Set(automations.flatMap(({ id }) => id ?? []));
  return automations.map((automation) => {
    const action = actionIds.get(automation.action) ?? "";
    const id = automation.id ?? slugFor(action, taken);
    taken.add(id);
    return { id, start: readStart(automation), action };
  });
}

export function automationProblem(object: ObjectEdit, { key, start, days, action }: AutomationEdit): string | null {
  if (!startOptions(object).some(({ value }) => value === start)) return "Choose when it runs";
  if (!automaticActions(object).some(({ value }) => value === action)) return "Choose an action that can run on its own";
  const same = object.automations.find(
    (other) => other.start === start && other.action === action && (!isDated(object, other) || other.days === days),
  );
  return same && same.key !== key ? "Another automation does the same" : null;
}
