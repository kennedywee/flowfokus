import type { Schemas } from "@flowfokus/api";
import type { Result } from "../../lib/result";
import { dayText } from "./automations";

type Detail = Pick<Schemas["AppDetail"], "app" | "draft" | "live">;
type Item = Schemas["AppObject"];

const SHOWN_RUNS = 50;

export interface ListedAutomation {
  key: string;
  app: Schemas["AppSummary"];
  name: string;
  objectName: string;
  live: boolean;
}

export interface LoadedAutomations {
  own: Schemas["AutomationSummary"][];
  automations: ListedAutomation[];
  runs: Result<HistoryItem[]>;
}

export function automationName({ fields, actions = [] }: Item, { action, start }: Schemas["AppAutomation"]): string {
  const label = action === undefined ? "Add an entry" : (actions.find(({ id }) => id === action)?.label ?? action);
  if (start.kind === "added" || start.kind === "changed") return `${label} when an entry is ${start.kind}`;
  if (start.kind === "booking.confirmed") return `${label} when a ${start.first ? "first " : ""}booking is made${start.programs ? " for chosen programs" : ""}`;
  if (start.kind === "booking.cancelled") return `${label} when a booking is cancelled${start.programs ? " for chosen programs" : ""}`;
  if (start.kind === "sale.paid") return `${label} when a sale is paid${start.products ? " for chosen products" : ""}`;
  const field = fields.find(({ id }) => id === start.field)?.label ?? start.field;
  return start.days === 0 ? `${label} on ${field}` : `${label} ${dayText(start.days)} ${field}`;
}

export function appAutomations({ app, draft, live }: Detail): ListedAutomation[] {
  const list = (manifest: Schemas["AppManifest"] | null, isLive: boolean) =>
    (manifest?.objects ?? []).flatMap((object) =>
      (object.automations ?? []).map((automation) => ({
        key: `${app.id}/${object.type}/${automation.id}`,
        app,
        name: automationName(object, automation),
        objectName: object.name,
        live: isLive,
      })),
    );
  const running = list(live, true);
  const known = new Set(running.map(({ key }) => key));
  return [...running, ...list(draft, false).filter(({ key }) => !known.has(key))];
}

export type HistoryItem = { kind: "app"; at: string; run: Schemas["AppRun"] } | { kind: "own"; at: string; run: Schemas["AutomationRun"] };

export const latestRuns = (apps: readonly Schemas["AppRun"][], own: readonly Schemas["AutomationRun"][]): HistoryItem[] =>
  [
    ...apps.map((run): HistoryItem => ({ kind: "app", at: run.ran_at, run })),
    ...own.map((run): HistoryItem => ({ kind: "own", at: run.created_at, run })),
  ]
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
    .slice(0, SHOWN_RUNS);
