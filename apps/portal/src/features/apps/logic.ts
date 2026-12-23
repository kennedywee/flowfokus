import type { Schemas } from "@flowfokus/api";
import { type FieldDraft, optionLines } from "../forms/facts";
import { automationManifest } from "./automations";
import type { ObjectEdit } from "./facts";

type Filter = Schemas["AppFilter"];
type Fields = Pick<ObjectEdit, "fields">;

export const NO_FILTER = "all";
export const filterKey = ({ field, value }: Filter) => JSON.stringify([field, value]);

export function readFilter(key: string): Filter | undefined {
  if (key === NO_FILTER) return undefined;
  const [field, value] = JSON.parse(key) as [string, string | boolean];
  return { field, value };
}

export function filterOptions(object: Pick<ObjectEdit, "fields"> | undefined): { value: string; label: string }[] {
  const filters = (object?.fields ?? []).flatMap(({ key: field, label, kind, options }) => {
    if (kind === "choice") return optionLines(options).map((value) => ({ value: filterKey({ field, value }), label: `${label}: ${value}` }));
    if (kind !== "checkbox") return [];
    return [true, false].map((value) => ({ value: filterKey({ field, value }), label: `${label}: ${value ? "Yes" : "No"}` }));
  });
  return [{ value: NO_FILTER, label: "Every entry" }, ...filters];
}

export const RULE_LABEL: Record<Schemas["AppRule"]["kind"], string> = { unique: "Unique", needed_when: "Needed if" };

export interface RuleEdit {
  key: string;
  kind: Schemas["AppRule"]["kind"];
  field: string;
  when: string;
}

export interface ActionEdit {
  key: string;
  id: string | null;
  label: string;
  when: string;
  asks: string[];
  sets: string[];
  codeReads: Schemas["AppCodeFact"][];
  codeSets: string[];
  sale?: Schemas["AppActionSale"];
  updates?: Schemas["AppActionUpdate"][];
}

type SetValue = Schemas["AppSet"];
export const setKey = ({ field, value }: SetValue) => JSON.stringify([field, value]);
export function readSet(key: string): SetValue {
  const [field, value] = JSON.parse(key) as [string, SetValue["value"]];
  return { field, value };
}

const UNIQUE_KINDS: ReadonlySet<FieldDraft["kind"]> = new Set(["text", "number", "date", "choice", "reference"]);

export const ruleFields = (object: Fields, kind: RuleEdit["kind"]) =>
  object.fields.filter((field) => (kind === "unique" ? UNIQUE_KINDS.has(field.kind) : field.kind !== "checkbox"));

export const conditionOptions = (object: Fields) => filterOptions(object).filter(({ value }) => value !== NO_FILTER);

export function setOptions({ fields }: Fields): { value: string; label: string }[] {
  return fields.flatMap(({ key: field, label, kind, options, required }) => {
    const offers: [SetValue["value"], string][] = [];
    if (kind === "choice") offers.push(...optionLines(options).map((option): [string, string] => [option, option]));
    if (kind === "checkbox") offers.push([true, "Yes"]);
    if (kind === "checkbox" && !required) offers.push([false, "No"]);
    if (kind === "date") offers.push(["today", "Today"]);
    if (!required) offers.push([null, "Empty"]);
    return offers.map(([value, text]) => ({ value: setKey({ field, value }), label: `${label}: ${text}` }));
  });
}

const setText = (value: SetValue["value"]) => (value === null ? "Empty" : value === true ? "Yes" : value === false ? "No" : value);

export function shownSets(object: Fields, sets: readonly string[]): { value: string; label: string }[] {
  const options = setOptions(object);
  const lost = sets.filter((key) => !options.some(({ value }) => value === key));
  return [
    ...options,
    ...lost.map((key) => {
      const { field, value } = readSet(key);
      const label = object.fields.find((candidate) => candidate.key === field)?.label ?? field;
      return { value: key, label: `${label}: ${setText(value)} (not available)` };
    }),
  ];
}

export function chooseSets(before: readonly string[], next: readonly string[]): string[] {
  const added = next.filter((key) => !before.includes(key)).map((key) => readSet(key).field);
  return next.filter((key) => !before.includes(key) || !added.includes(readSet(key).field));
}

export const newRule = (object: Fields): RuleEdit => ({
  key: crypto.randomUUID(),
  kind: "unique",
  field: ruleFields(object, "unique")[0]?.key ?? "",
  when: "",
});

export const newAction = (): ActionEdit => ({ key: crypto.randomUUID(), id: null, label: "", when: NO_FILTER, asks: [], sets: [], codeReads: [], codeSets: [] });

export const editLogic = ({ rules = [], actions = [] }: Pick<Schemas["AppObject"], "rules" | "actions">) => ({
  rules: rules.map((rule): RuleEdit => ({
    key: crypto.randomUUID(),
    kind: rule.kind,
    field: rule.field,
    when: rule.kind === "needed_when" ? filterKey(rule.when) : "",
  })),
  actions: actions.map((action): ActionEdit => ({
    key: crypto.randomUUID(),
    id: action.id,
    label: action.label,
    when: action.when ? filterKey(action.when) : NO_FILTER,
    asks: action.asks,
    sets: action.sets.map(setKey),
    codeReads: action.code?.reads ?? [],
    codeSets: action.code?.sets ?? [],
    ...(action.sale ? { sale: action.sale } : {}),
    ...(action.updates ? { updates: action.updates } : {}),
  })),
});

export function fitLogic(object: ObjectEdit): ObjectEdit {
  const known = new Set(object.fields.map(({ key }) => key));
  return {
    ...object,
    actions: object.actions.map(({ sale, updates, ...action }) => ({
      ...action,
      ...(sale && [sale.member, sale.price, sale.sale].every((field) => known.has(field)) ? { sale } : {}),
      ...(updates ? { updates: updates.filter(({ record, from }) => known.has(record) && known.has(from)) } : {}),
      asks: action.asks.filter((field) => known.has(field)),
      sets: action.sets.filter((key) => known.has(readSet(key).field)),
      codeSets: action.codeSets.filter((field) => known.has(field)),
    })),
  };
}

export function logicManifest(
  { fields, rules, actions, automations }: Pick<ObjectEdit, "fields" | "rules" | "actions" | "automations">,
  slugFor: (label: string, taken: ReadonlySet<string>) => string,
): Pick<Schemas["AppObject"], "rules" | "actions" | "automations"> {
  const taken = new Set(actions.flatMap(({ id }) => id ?? []));
  const ids = new Map<string, string>();
  const written = {
    rules: rules.flatMap(({ kind, field, when }): Schemas["AppRule"][] => {
      if (kind === "unique") return [{ kind, field }];
      const filter = readFilter(when);
      return filter ? [{ kind, field, when: filter }] : [];
    }),
    actions: actions.map(({ key, id: kept, label, when, asks, sets, codeReads, codeSets, sale, updates }) => {
      const id = kept ?? slugFor(label, taken);
      taken.add(id);
      ids.set(key, id);
      const filter = readFilter(when);
      const code = codeSets.length > 0 ? { code: { reads: codeReads, sets: codeSets } } : {};
      return { id, label: label.trim(), ...(filter ? { when: filter } : {}), asks, sets: sets.map(readSet), ...code, ...(sale ? { sale } : {}), ...(updates?.length ? { updates } : {}) };
    }),
  };
  const automatic = automationManifest({ fields, automations }, ids, slugFor);
  return {
    ...(written.rules.length ? { rules: written.rules } : {}),
    ...(written.actions.length ? { actions: written.actions } : {}),
    ...(automatic.length ? { automations: automatic } : {}),
  };
}

const offers = (options: readonly { value: string }[], value: string) => options.some((option) => option.value === value);

export function ruleProblem(object: ObjectEdit, { kind, field, when }: RuleEdit): string | null {
  if (!ruleFields(object, kind).some(({ key }) => key === field)) return "Choose a field";
  return kind === "needed_when" && !offers(conditionOptions(object), when) ? "Choose when it is needed" : null;
}

export function actionProblem(object: ObjectEdit, { label, when, asks, sets, codeSets, sale, updates = [] }: ActionEdit): string | null {
  if (!label.trim()) return "Enter a name, for example Rent";
  if (!offers(filterOptions(object), when)) return "Choose which entries offer it";
  if (asks.length + sets.length + codeSets.length + updates.length === 0 && !sale) return "Choose what it asks for or sets";
  const options = setOptions(object);
  if (sets.some((key) => !offers(options, key))) return "Choose again what it sets";
  const twice = object.fields.find(({ key }) => asks.includes(key) && sets.some((set) => readSet(set).field === key));
  if (twice) return `It cannot both ask for and set ${twice.label}`;
  const decided = object.fields.find(({ key }) => codeSets.includes(key) && (asks.includes(key) || sets.some((set) => readSet(set).field === key)));
  return decided ? `Only the code can set ${decided.label}` : null;
}
