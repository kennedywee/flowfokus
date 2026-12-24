import type { Schemas } from "@flowfokus/api";
import { getApp, listAppRuns, listApps } from "../../lib/app.functions";
import { listAutomationRuns, listAutomations } from "../../lib/automation.functions";
import type { Result } from "../../lib/result";
import { listPrograms, listProducts } from "../../lib/staff.functions";
import { isUuid } from "../../lib/validate";
import type { Picks } from "./automations";
import { appAutomations, latestRuns, type LoadedAutomations } from "./automationList";

export async function loadApp(slug: string, id: string): Promise<Result<Schemas["AppDetail"]>> {
  return isUuid(id) ? getApp({ data: { slug, id } }) : { ok: false, error: { status: 404, code: "not_found", message: "App not found" } };
}

export async function loadPicks(slug: string): Promise<Picks> {
  const [programs, products] = await Promise.all([listPrograms({ data: { slug } }), listProducts({ data: { slug } })]);
  const named = (found: Result<{ id: string; name: string }[]>) => (found.ok ? found.data.map(({ id, name }) => ({ value: id, label: name })) : []);
  const tickets = programs.ok
    ? programs.data.flatMap(({ name, ticket_product_id: id }) => (id ? [{ value: id, label: `Ticket for ${name}` }] : []))
    : [];
  return { programs: named(programs), products: [...named(products), ...tickets] };
}

function together<T>(results: readonly Result<T>[]): Result<T[]> {
  const data: T[] = [];
  for (const result of results) {
    if (!result.ok) return result;
    data.push(result.data);
  }
  return { ok: true, data };
}

export async function loadAutomations(slug: string): Promise<Result<LoadedAutomations>> {
  const [found, own, ownRuns] = await Promise.all([
    listApps({ data: { slug } }),
    listAutomations({ data: { slug } }),
    listAutomationRuns({ data: { slug } }),
  ]);
  if (!found.ok) return found;
  if (!own.ok) return own;
  const apps = found.data.filter(({ archived_at }) => archived_at === null);
  const [details, runs] = await Promise.all([
    Promise.all(apps.map(({ id }) => getApp({ data: { slug, id } }))),
    Promise.all(apps.map(({ id }) => listAppRuns({ data: { slug, id } }))),
  ]);
  const loaded = together(details);
  if (!loaded.ok) return loaded;
  const appRuns = together(runs);
  return {
    ok: true,
    data: {
      own: own.data,
      automations: loaded.data.flatMap(appAutomations),
      runs: !appRuns.ok ? appRuns : !ownRuns.ok ? ownRuns : { ok: true, data: latestRuns(appRuns.data.flat(), ownRuns.data) },
    },
  };
}
