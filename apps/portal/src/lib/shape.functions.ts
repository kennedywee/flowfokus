import { createServerFn } from "@tanstack/react-start";
import type { Schemas } from "@flowfokus/api";
import { callStaff } from "../server/api";
import type { Result } from "./result";
import {
  shapeChangeInput,
  type ShapeChangeInput,
  shapeStartInput,
  type ShapeStartInput,
  shapeUndoInput,
  type ShapeUndoInput,
  slugInput,
  type SlugInput,
} from "./validate";

type Shape = Result<Schemas["Shape"]>;

export const getShape = createServerFn({ method: "GET" })
  .validator((input: SlugInput) => slugInput(input))
  .handler(async ({ data }): Promise<Shape> => callStaff(data.slug, (api) => api.GET("/staff/shape")));

export const changeShape = createServerFn({ method: "POST" })
  .validator((input: ShapeChangeInput) => shapeChangeInput(input))
  .handler(async ({ data: { slug, ...body } }): Promise<Shape> => callStaff(slug, (api) => api.PATCH("/staff/shape", { body })));

export const startShape = createServerFn({ method: "POST" })
  .validator((input: ShapeStartInput) => shapeStartInput(input))
  .handler(async ({ data: { slug, ...body } }): Promise<Shape> => callStaff(slug, (api) => api.POST("/staff/shape/start", { body })));

export const undoShape = createServerFn({ method: "POST" })
  .validator((input: ShapeUndoInput) => shapeUndoInput(input))
  .handler(async ({ data: { slug, ...body } }): Promise<Shape> => callStaff(slug, (api) => api.POST("/staff/shape/undo", { body })));
