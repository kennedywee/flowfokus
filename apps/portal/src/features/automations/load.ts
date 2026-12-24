import type { Schemas } from "@flowfokus/api";
import { getAutomation, listAutomationRuns } from "../../lib/automation.functions";
import type { Result } from "../../lib/result";
import { listObjects, listProducts, listPrograms } from "../../lib/staff.functions";
import { isUuid } from "../../lib/validate";

export interface Choices {
  objects: Schemas["ObjectDefinition"][];
  memberships: { value: string; label: string }[];
  programs: { value: string; label: string }[];
}

export interface LoadedAutomation {
  automation: Result<Schemas["AutomationDetail"]>;
  runs: Result<Schemas["AutomationRun"][]>;
  choices: Choices;
}

const notFound = { ok: false, error: { status: 404, code: "not_found", message: "Automation not found" } } as const;

export async function loadAutomationPage(slug: string, id: string): Promise<LoadedAutomation> {
  if (!isUuid(id)) return { automation: notFound, runs: notFound, choices: { objects: [], memberships: [], programs: [] } };
  const [automation, runs, objects, products, programs] = await Promise.all([
    getAutomation({ data: { slug, id } }),
    listAutomationRuns({ data: { slug, id } }),
    listObjects({ data: { slug } }),
    listProducts({ data: { slug } }),
    listPrograms({ data: { slug } }),
  ]);
  const named = ({ id: value, name: label }: { id: string; name: string }) => ({ value, label });
  return {
    automation,
    runs,
    choices: {
      objects: objects.ok ? objects.data : [],
      memberships: products.ok ? products.data.filter(({ kind }) => kind === "membership").map(named) : [],
      programs: programs.ok ? programs.data.map(named) : [],
    },
  };
}
