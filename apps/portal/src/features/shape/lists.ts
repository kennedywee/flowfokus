import type { Schemas } from "@flowfokus/api";
import type { FieldRecord } from "../apps/business";

type List = Schemas["AppObject"];

const MAX_COLUMNS = 6;

const freeSlug = (name: string, taken: ReadonlySet<string>) => {
  const plain = name.normalize("NFKD").replace(/\p{Mn}+/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 50).replace(/^-+|-+$/g, "") || "list";
  let slug = plain;
  for (let n = 2; taken.has(slug); n += 1) slug = `${plain}-${n}`;
  return slug;
};

export function newListChanges({ pages }: Schemas["AppManifest"], list: List): Schemas["ShapeChanges"] {
  const slug = freeSlug(list.name, new Set(pages.map((page) => page.slug)));
  const columns = list.fields.slice(0, MAX_COLUMNS).map(({ id }) => id);
  return { objects: [list], pages: [{ slug, title: list.name, blocks: [{ kind: "table", title: list.name, object_type: list.type, columns }] }] };
}

export function listFieldChanges({ objects, pages }: Schemas["AppManifest"], type: string, fields: Schemas["AppField"][]): Schemas["ShapeChanges"] {
  const object = objects.find((candidate) => candidate.type === type);
  if (!object) return {};
  const before = new Set(object.fields.map(({ id }) => id));
  const left = new Set(fields.map(({ id }) => id));
  const added = fields.flatMap(({ id }) => (before.has(id) ? [] : [id]));
  const changed = pages.flatMap((page) => {
    const blocks = page.blocks.map((block) => {
      if (block.kind !== "table" || block.object_type !== type) return block;
      const columns = [...block.columns.filter((id) => left.has(id)), ...added].slice(0, MAX_COLUMNS);
      return { ...block, columns: columns.length > 0 ? columns : fields.slice(0, 1).map(({ id }) => id) };
    });
    return JSON.stringify(blocks) === JSON.stringify(page.blocks) ? [] : [{ ...page, blocks }];
  });
  return { objects: [{ ...object, fields }], ...(changed.length > 0 ? { pages: changed } : {}) };
}

export function recordFieldChanges(manifest: Schemas["AppManifest"], record: FieldRecord, fields: Schemas["AppField"][]): Schemas["ShapeChanges"] {
  const left = new Set(fields.map(({ id }) => id));
  const gone = (manifest.record_fields?.[record] ?? []).filter(({ id }) => !left.has(id));
  return {
    ...(fields.length > 0 ? { record_fields: { [record]: fields } } : {}),
    ...(gone.length > 0 ? { remove: { record_fields: gone.map(({ id }) => ({ record, id })) } } : {}),
  };
}
