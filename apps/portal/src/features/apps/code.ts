import { findRecordKind, type Schemas } from "@flowfokus/api";
import { type AppEdit, appManifest } from "./facts";

type Manifest = Schemas["AppManifest"];

export const MAX_CODE = 32_768;
export const FACT_LABEL: Record<Schemas["AppCodeFact"], string> = { prices: "Prices", members: "Linked members" };

export interface CodeUse {
  id: string;
  name: string;
  reads: string;
  sets: string | null;
}

type Shape = { name: string; fields: readonly Schemas["AppField"][] };

function findShape({ objects, record_fields: added = {} }: Pick<Manifest, "objects" | "record_fields">, type: string): Shape | undefined {
  const kind = findRecordKind(type);
  if (!kind) return objects.find((object) => object.type === type);
  const { record, name, fields } = kind;
  const own = record === "session" || record === "booking" ? [] : (added[record] ?? []);
  return { name: `${name}s`, fields: [...fields, ...own] };
}

const shapeText = ({ name, fields }: Shape) => `${name} (${fields.map(({ label }) => label).join(", ")})`;
type Used = Pick<Manifest, "objects" | "pages" | "record_fields" | "decisions">;

const readTexts = (manifest: Used, reads: readonly Schemas["AppRead"][]) =>
  reads.flatMap(({ object_type: type }) => {
    const shape = findShape(manifest, type);
    return shape ? [shapeText(shape)] : [];
  });

export const listViews = (manifest: Used): CodeUse[] =>
  manifest.pages.flatMap(({ blocks }) =>
    blocks.flatMap((block) => {
      const object = block.kind === "view" ? findShape(manifest, block.object_type) : undefined;
      return block.kind === "view" && object
        ? [{ id: block.view, name: block.title, reads: [shapeText(object), ...readTexts(manifest, block.reads ?? [])].join(", "), sets: null }]
        : [];
    }),
  );

const listScreens = (manifest: Used) => {
  const { pages } = manifest;
  const blocks = pages.flatMap((page) => page.blocks.flatMap((block) => (block.kind === "screen" ? [block] : [])));
  return blocks.flatMap((block) => {
    const object = findShape(manifest, block.object_type);
    return object ? [{ ...block, object }] : [];
  });
};

export function codeUses(manifest: Used): CodeUse[] {
  const screens = listScreens(manifest).map(({ draw, title, object, reads = [] }) => ({
    id: draw,
    name: title,
    reads: [shapeText(object), ...readTexts(manifest, reads)].join(", "),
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
  const decisions = (manifest.decisions ?? []).map(({ id, label, asked, reads }) => ({
    id,
    name: label,
    reads: [
      ...readTexts(manifest, [{ as: "member", object_type: "$members" }, ...(asked === "booking" ? [{ as: "program", object_type: "$programs" }] : [])]),
      asked === "booking" ? "The session" : "The price",
      ...readTexts(manifest, reads),
    ].join(", "),
    sets: null,
  }));
  return [...actions, ...screens, ...decisions];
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

function checkFields(manifest: Used, { asked, reads }: Pick<Schemas["AppDecision"], "asked" | "reads">): string {
  const given: Schemas["AppRead"][] = [{ as: "member", object_type: "$members" }, ...(asked === "booking" ? [{ as: "program", object_type: "$programs" }] : [])];
  const own = new Set(given.map(({ as }) => as));
  const sources = [...given, ...reads.map(({ as, ...read }) => ({ ...read, as: own.has(as) ? `records.${as}` : as }))].map(
    ({ as, object_type: type }) => [as, findShape(manifest, type)?.fields ?? []] as const,
  );
  const lines = sources.flatMap(([name, fields]) => {
    const names = [...fieldLabels(fields)].map(([id, label]) => `${JSON.stringify(label)}: ${JSON.stringify(id)}`);
    return names.length ? [`      ${JSON.stringify(name)}: { ${names.join(", ")} },\n`] : [];
  });
  return lines.length ? `    const fields = {\n${lines.join("")}    };\n` : "";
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
  const decisions = (manifest.decisions ?? []).map(({ id, asked, reads }) => {
    const about = ["member", ...(asked === "booking" ? ["program", "session"] : ["price"]), "records", "today"].join(", ");
    return `  ${JSON.stringify(id)}({ ${about} }) {\n${checkFields(manifest, { asked, reads })}    return { allow: true };\n  },`;
  });
  const parts = [...actions, ...screens.values(), ...decisions];
  return `export default {\n${parts.join("\n\n")}\n};\n`;
}

// WHY: The starter code names each function, so a later change of a title cannot rename the function.
export function addStarterCode(edit: AppEdit): Pick<AppEdit, "code" | "objects" | "pages" | "business"> {
  const manifest = appManifest(edit);
  return {
    code: startCode(edit),
    business: { ...edit.business, checks: edit.business.checks.map((check, index) => ({ ...check, id: manifest.decisions?.[index]?.id ?? check.id })) },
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
