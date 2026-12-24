import type { FormDraft, Schemas } from "@flowfokus/api";
import type { OwnEntries } from "../server/site";

type Table = Pick<Schemas["PageTable"], "columns" | "rows">;

export interface SiteEntry {
  id: string;
  name: string;
  values: Schemas["FormValues"];
  names: Record<string, string>;
  actions: string[];
}

function toEntry({ columns }: Table, values: Schemas["FormValues"], id: string, actions: string[]): SiteEntry {
  const naming = columns.find(({ kind }) => kind === "text");
  const links = columns.flatMap(({ id: column, kind }) => (kind === "reference" && typeof values[column] === "string" ? [[column, values[column]] as const] : []));
  return { id, name: String((naming && values[naming.id]) ?? ""), values, names: Object.fromEntries(links), actions };
}

// WHY: The API gives no ids for what everyone can see, so the place in the list stands in for one.
export const siteViewData = ({ table }: Pick<Schemas["PublicPage"], "table">, own: OwnEntries) => ({
  entries: table.rows.map((values, index) => toEntry(table, values, String(index + 1), [])),
  own: own.kind === "table" ? own.table.rows.map((values, index) => toEntry(own.table, values, own.table.entries[index]?.id ?? "", own.table.entries[index]?.available_actions ?? [])) : [],
  signedIn: own.kind === "table",
  canRequest: own.kind === "table" && own.table.request !== null,
});

export function splitAnswers(asks: readonly Schemas["FormField"][], given: unknown): { values: Schemas["FormValues"]; draft: FormDraft; isComplete: boolean } {
  const answers = (typeof given === "object" && given !== null ? given : {}) as Record<string, unknown>;
  const known = asks.flatMap(({ id }) => {
    const value = answers[id];
    return value === undefined || value === null || value === "" ? [] : [[id, value as Schemas["FormValues"][string]] as const];
  });
  return {
    values: Object.fromEntries(known),
    draft: Object.fromEntries(known.map(([id, value]) => [id, typeof value === "number" ? String(value) : value])),
    isComplete: known.length === asks.length,
  };
}
