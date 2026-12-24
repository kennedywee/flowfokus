import { useState } from "react";
import type { Schemas } from "@flowfokus/api";
import { Section } from "../members/Section";
import { codeUses, listViews } from "./code";

export function AppCode({ manifest }: { manifest: Schemas["AppManifest"] }) {
  const [open, setOpen] = useState(false);
  const parts = [...(manifest.views ?? []).map(({ source }) => source), ...(manifest.code === undefined ? [] : [manifest.code])];
  if (parts.length === 0) return null;
  return (
    <Section id="app-code" title="Code" more={{ open, onToggle: () => setOpen(!open) }}>
      <ul className="app-outline">
        {[...listViews(manifest), ...codeUses(manifest)].map(({ id, name, reads, sets }, index) => (
          <li key={`${index}/${id}`} className="app-outline__line">
            <span className="app-outline__label">{name}</span>
            <span>
              Reads: {reads}
              {sets === null ? null : (
                <>
                  <br />
                  Sets: {sets}
                </>
              )}
            </span>
          </li>
        ))}
      </ul>
      {open ? parts.map((code, index) => (
          <pre key={index} className="app-code app-code--shown">
            <code>{code}</code>
          </pre>
        )) : null}
    </Section>
  );
}
