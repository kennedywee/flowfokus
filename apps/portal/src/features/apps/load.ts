import type { Schemas } from "@flowfokus/api";
import { getApp } from "../../lib/app.functions";
import type { Result } from "../../lib/result";
import { isUuid } from "../../lib/validate";

export async function loadApp(slug: string, id: string): Promise<Result<Schemas["AppDetail"]>> {
  return isUuid(id) ? getApp({ data: { slug, id } }) : { ok: false, error: { status: 404, code: "not_found", message: "App not found" } };
}
