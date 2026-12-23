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
  apps: Schemas["AppSummary"][];
  automations: ListedAutomation[];
  runs: Result<Schemas["AppRun"][]>;
}

export function automationName({ fields, actions = [] }: Item, { action, start }: Schemas["AppAutomation"]): string {
  const label = actions.find(({ id }) => id === action)?.label ?? action;
  if (start.kind !== "date") return `${label} when an entry is ${start.kind}`;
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

export const latestRuns = (lists: readonly Schemas["AppRun"][][]): Schemas["AppRun"][] =>
  lists
    .flat()
    .sort((a, b) => Date.parse(b.ran_at) - Date.parse(a.ran_at))
    .slice(0, SHOWN_RUNS);
