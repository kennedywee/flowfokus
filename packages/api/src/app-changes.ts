import type { components } from "./schema.d.ts";

type AppChange = components["schemas"]["AppChange"];

const ACTION: Record<AppChange["action"], string> = { added: "Added", changed: "Changed", removed: "Removed" };
const SUBJECT: Partial<Record<string, string>> & Record<AppChange["subject"], string> = {
  app: "app name or icon",
  object: "object",
  field: "field",
  rule: "rule",
  action: "action",
  automation: "automation",
  code: "code",
  page: "page",
  member_panel: "section on the member page",
  program_panel: "section on the program page",
  sale_panel: "section on the sale page",
  site_page: "public page",
  record_field: "field",
  decision: "check",
  sidebar: "sidebar",
  record_page: "layout of the",
  look: "colors and layout of the shell",
  view: "custom screen",
};
const UNNAMED: ReadonlySet<string> = new Set(["app", "code", "sidebar", "look"]);

export function changeText({ action, subject, name, parent, entry_count }: AppChange): string {
  const what = UNNAMED.has(subject) ? `${ACTION[action]} ${SUBJECT[subject]}` : `${ACTION[action]} ${SUBJECT[subject] ?? "part"} ${name}`;
  const kept = entry_count ? ` · ${entry_count} ${entry_count === 1 ? "entry" : "entries"} kept` : "";
  return `${what}${parent ? ` in ${parent}` : ""}${kept}`;
}
