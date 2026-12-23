import type { Schemas } from "@flowfokus/api";
import type { Result } from "../../lib/result";
import { listEntries, listObjects } from "../../lib/staff.functions";

type Definition = Schemas["ObjectDefinition"];

export async function loadObject(slug: string, id: string): Promise<Result<Definition>> {
  const objects = await listObjects({ data: { slug } });
  if (!objects.ok) return objects;
  const object = objects.data.find((item) => item.id === id);
  return object ? { ok: true, data: object } : { ok: false, error: { status: 404, code: "not_found", message: "Metaobject not found" } };
}

export async function loadObjectPage(slug: string, id: string): Promise<Result<{ object: Definition; entries: Schemas["ObjectEntry"][] }>> {
  const object = await loadObject(slug, id);
  if (!object.ok) return object;
  const entries = await listEntries({ data: { slug, id } });
  return entries.ok ? { ok: true, data: { object: object.data, entries: entries.data } } : entries;
}
