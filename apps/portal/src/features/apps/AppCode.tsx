import { useState } from "react";
import type { Schemas } from "@flowfokus/api";
import { Section } from "../members/Section";
import { codeUses } from "./code";

export function AppCode({ manifest }: { manifest: Schemas["AppManifest"] }) {
  const [open, setOpen] = useState(false);
  if (manifest.code === undefined) return null;
  return (
    <Section id="app-code" title="Code" more={{ open, onToggle: () => setOpen(!open) }}>
      <ul className="app-outline">
        {codeUses(manifest).map(({ id, action, reads, sets }) => (
          <li key={id} className="app-outline__line">
            <span className="app-outline__label">{action}</span>
            <span>
              Reads: {reads}
              <br />
              Sets: {sets}
            </span>
          </li>
        ))}
      </ul>
      {open ? (
        <pre className="app-code app-code--shown">
          <code>{manifest.code}</code>
        </pre>
      ) : null}
    </Section>
  );
}
