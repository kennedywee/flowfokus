// Generates packages/api/src/staff-actions.json from packages/api/openapi.yaml.
// It lists what staff can do through the API. The assistant works from it, so a
// new endpoint needs no new tool.
import { readFileSync, writeFileSync } from "node:fs";
import { parse } from "yaml";

const source = new URL("../packages/api/openapi.yaml", import.meta.url);
const output = new URL("../packages/api/src/staff-actions.json", import.meta.url);
const { paths, components } = parse(readFileSync(source, "utf8"));

const METHODS = ["get", "post", "put", "patch", "delete"];
// WHY: The assistant does not talk to itself, the list of a person's gyms belongs to no gym, a person builds an automation on its canvas, the shape has its own tools, and only a browser runs the code of a view.
const OUTSIDE = /^\/staff\/(assistant|memberships|automations|automation-runs|shape|app-views)/;

const resolve = (value) => (value?.$ref ? value.$ref.split("/").slice(1).reduce((found, key) => found[key], { components }) : value);
const nameOf = (ref) => ref.split("/").at(-1);

const schemas = {};
function shorten(value) {
  if (Array.isArray(value)) return value.map(shorten);
  if (typeof value !== "object" || value === null) return value;
  if (value.$ref) {
    const name = nameOf(value.$ref);
    if (!(name in schemas)) {
      schemas[name] = null;
      schemas[name] = shorten(resolve(value));
    }
    return { $ref: name };
  }
  return Object.fromEntries(
    Object.entries(value).flatMap(([key, inner]) => {
      if (key === "example" || key === "discriminator") return [];
      return [[key === "x-extensible-enum" ? "enum" : key, shorten(inner)]];
    }),
  );
}

const tidy = (text) => text?.replace(/\s+/g, " ").trim();
const actions = Object.entries(paths)
  .filter(([path]) => path.startsWith("/staff/") && !OUTSIDE.test(path))
  .flatMap(([path, methods]) =>
    METHODS.filter((method) => methods[method]).map((method) => {
      const { operationId, summary, description, parameters = [], requestBody } = methods[method];
      const inputs = parameters.map(resolve).filter((parameter) => parameter.in !== "header");
      const body = requestBody?.content?.["application/json"]?.schema;
      return {
        id: operationId,
        method: method.toUpperCase(),
        path,
        summary: tidy(summary),
        ...(description && { description: tidy(description) }),
        params: inputs.map(({ name, in: place, required = false, description: about, schema }) => ({
          name,
          in: place,
          required,
          ...(about && { description: tidy(about) }),
          schema: shorten(schema),
        })),
        body: body ? shorten(body) : null,
        body_required: Boolean(requestBody?.required),
      };
    }),
  );

writeFileSync(output, `${JSON.stringify({ actions, schemas }, null, 1)}\n`);
