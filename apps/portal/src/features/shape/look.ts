import type { Schemas } from "@flowfokus/api";

type Accent = NonNullable<Schemas["AppLook"]["accent"]>;

export const ACCENTS: readonly { value: Accent; label: string }[] = [
  { value: "ink", label: "Ink" },
  { value: "blue", label: "Blue" },
  { value: "green", label: "Green" },
  { value: "orange", label: "Orange" },
  { value: "rose", label: "Rose" },
  { value: "violet", label: "Violet" },
];
