import type { Schemas } from "@flowfokus/api";
import { type AppEdit, appManifest } from "./facts";

type Manifest = Schemas["AppManifest"];

export const MAX_CODE = 32_768;
export const FACT_LABEL: Record<Schemas["AppCodeFact"], string> = { prices: "Prices" };

export interface CodeUse {
  id: string;
  action: string;
  reads: string;
  sets: string;
}

export function codeUses({ objects }: Pick<Manifest, "objects">): CodeUse[] {
  return objects.flatMap(({ fields, actions = [] }) =>
    actions.flatMap(({ id, label, asks, code }) => {
      if (!code) return [];
      const names = (ids: readonly string[]) => ids.map((field) => fields.find((item) => item.id === field)?.label ?? field);
      const reads = ["The entry", ...names(asks), ...code.reads.map((fact) => FACT_LABEL[fact] ?? fact)];
      return [{ id, action: label, reads: reads.join(", "), sets: names(code.sets).join(", ") }];
    }),
  );
}

function fieldLabels(fields: readonly Schemas["AppField"][]): Map<string, string> {
  const labels = new Map<string, string>();
  const taken = new Set<string>();
  for (const { id, label } of fields) {
    let name = label;
    for (let n = 2; taken.has(name); n += 1) name = `${label} ${n}`;
    taken.add(name);
    labels.set(id, name);
  }
  return labels;
}

export function startCode(edit: AppEdit): string {
  const parts = appManifest(edit).objects.flatMap(({ fields, actions = [] }) => {
    const labels = fieldLabels(fields);
    const names = fields.map(({ id }) => `    ${JSON.stringify(labels.get(id))}: ${JSON.stringify(id)},`).join("\n");
    return actions.flatMap(({ id, code }) => {
      if (!code) return [];
      const facts = ["entry", "answers", "today", ...code.reads].join(", ");
      const sets = code.sets.map((field) => `[fields[${JSON.stringify(labels.get(field) ?? field)}]]: null`);
      return [`  ${JSON.stringify(id)}({ ${facts} }) {\n    const fields = {\n${names.replaceAll(/^/gm, "  ")}\n    };\n    return { set: { ${sets.join(", ")} } };\n  },`];
    });
  });
  return `export default {\n${parts.join("\n\n")}\n};\n`;
}

