import type { Schemas } from "@flowfokus/api";
import { type AppEdit, appManifest } from "./facts";

type Manifest = Schemas["AppManifest"];

export const MAX_CODE = 32_768;
export const FACT_LABEL: Record<Schemas["AppCodeFact"], string> = { prices: "Prices" };

export interface CodeUse {
  id: string;
  name: string;
  reads: string;
  sets: string | null;
}

const listScreens = ({ objects, pages }: Pick<Manifest, "objects" | "pages">) => {
  const blocks = pages.flatMap((page) => page.blocks.flatMap((block) => (block.kind === "screen" ? [block] : [])));
  return blocks.flatMap((block) => {
    const object = objects.find(({ type }) => type === block.object_type);
    return object ? [{ ...block, object }] : [];
  });
};

export function codeUses(manifest: Pick<Manifest, "objects" | "pages">): CodeUse[] {
  const screens = listScreens(manifest).map(({ draw, title, object }) => ({
    id: draw,
    name: title,
    reads: `${object.name} (${object.fields.map(({ label }) => label).join(", ")})`,
    sets: null,
  }));
  const actions = manifest.objects.flatMap(({ fields, actions = [] }) =>
    actions.flatMap(({ id, label, asks, code }) => {
      if (!code) return [];
      const names = (ids: readonly string[]) => ids.map((field) => fields.find((item) => item.id === field)?.label ?? field);
      const reads = ["The entry", ...names(asks), ...code.reads.map((fact) => FACT_LABEL[fact] ?? fact)];
      return [{ id, name: label, reads: reads.join(", "), sets: names(code.sets).join(", ") }];
    }),
  );
  return [...actions, ...screens];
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
  const manifest = appManifest(edit);
  const actions = manifest.objects.flatMap(({ fields, actions = [] }) => {
    const labels = fieldLabels(fields);
    const names = fields.map(({ id }) => `    ${JSON.stringify(labels.get(id))}: ${JSON.stringify(id)},`).join("\n");
    return actions.flatMap(({ id, code }) => {
      if (!code) return [];
      const facts = ["entry", "answers", "today", ...code.reads].join(", ");
      const sets = code.sets.map((field) => `[fields[${JSON.stringify(labels.get(field) ?? field)}]]: null`);
      return [`  ${JSON.stringify(id)}({ ${facts} }) {\n    const fields = {\n${names.replaceAll(/^/gm, "  ")}\n    };\n    return { set: { ${sets.join(", ")} } };\n  },`];
    });
  });
  const screens = new Map(
    listScreens(manifest).map(({ draw, object }) => {
      const status = object.fields.find(({ kind }) => kind === "choice");
      const tile = ["title: name", ...(status ? [`text: values[${JSON.stringify(status.id)}]`] : []), "entry: id"].join(", ");
      return [draw, `  ${JSON.stringify(draw)}({ entries, today }) {\n    const items = entries.map(({ id, name, values, names, actions }) => ({ ${tile} }));\n    return [{ kind: "grid", columns: 4, items }];\n  },`];
    }),
  );
  const parts = [...actions, ...screens.values()];
  return `export default {\n${parts.join("\n\n")}\n};\n`;
}

// WHY: The starter code names each function, so a later change of a title cannot rename the function.
export function addStarterCode(edit: AppEdit): Pick<AppEdit, "code" | "objects" | "pages"> {
  const manifest = appManifest(edit);
  return {
    code: startCode(edit),
    objects: edit.objects.map((object, o) => ({
      ...object,
      actions: object.actions.map((action, a) => ({ ...action, id: manifest.objects[o]?.actions?.[a]?.id ?? action.id })),
    })),
    pages: edit.pages.map((page, p) => ({
      ...page,
      blocks: page.blocks.map((block, b) => {
        const saved = manifest.pages[p]?.blocks[b];
        return saved?.kind === "screen" ? { ...block, draw: saved.draw } : block;
      }),
    })),
  };
}
