import type { ComponentType } from "react";

// WHY: Excluded in production builds so gallery examples never ship.
const modules = import.meta.env.DEV
  ? import.meta.glob<{ default: ComponentType }>("./examples/*.tsx", { eager: true })
  : {};
const sources = import.meta.env.DEV
  ? import.meta.glob<string>("./examples/*.tsx", { eager: true, query: "?raw", import: "default" })
  : {};

export interface LoadedExample {
  Component: ComponentType;
  code: string;
}

export function loadExample(file: string): LoadedExample | null {
  const path = `./examples/${file}.tsx`;
  const module = modules[path];
  const code = sources[path];
  if (!module || code == null) return null;
  return { Component: module.default, code: code.trimEnd() };
}
