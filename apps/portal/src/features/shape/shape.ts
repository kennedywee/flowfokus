import { createContext, useContext } from "react";
import type { Schemas } from "@flowfokus/api";
import type { Result } from "../../lib/result";
import type { Group } from "./sidebar";

export type Outcome = Promise<Result<Schemas["Shape"]>>;

export interface Shaping {
  allowed: boolean;
  customizing: boolean;
  customize: (on: boolean) => void;
  panelOpen: boolean;
  openPanel: (open: boolean) => void;
  groups: Group[];
  look: Schemas["AppLook"];
  saving: boolean;
  change: (changes: Schemas["ShapeChanges"], options?: { quiet?: boolean }) => Outcome;
  edit: (build: (manifest: Schemas["AppManifest"]) => Schemas["ShapeChanges"], options?: { quiet?: boolean }) => Outcome;
  start: (blueprint: string | null) => Outcome;
  undo: () => Outcome;
}

export const ShapingContext = createContext<Shaping | null>(null);

export function useShape(): Shaping {
  const shaping = useContext(ShapingContext);
  if (!shaping) throw new Error("useShape must be used within a ShapeProvider.");
  return shaping;
}
