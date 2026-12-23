import type { Schemas } from "@flowfokus/api";
import type { Result } from "../../lib/result";
import { listForms, listPrograms } from "../../lib/staff.functions";
import type { LoadedForms } from "./FormsList";

export async function loadForms(slug: string): Promise<Result<LoadedForms>> {
  const [forms, programs] = await Promise.all([listForms({ data: { slug } }), listPrograms({ data: { slug } })]);
  if (!forms.ok) return forms;
  return { ok: true, data: { forms: forms.data, programs: programs.ok ? programs.data : [] } };
}

export async function loadForm(slug: string, id: string): Promise<Result<{ form: Schemas["Form"]; programs: LoadedForms["programs"] }>> {
  const loaded = await loadForms(slug);
  if (!loaded.ok) return loaded;
  const form = loaded.data.forms.find((item) => item.id === id);
  return form
    ? { ok: true, data: { form, programs: loaded.data.programs } }
    : { ok: false, error: { status: 404, code: "not_found", message: "Form not found" } };
}
