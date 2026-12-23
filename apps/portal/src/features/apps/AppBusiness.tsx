import type { Schemas } from "@flowfokus/api";
import { PAGES } from "../../lib/pages";
import { Section } from "../members/Section";
import { businessOutline } from "./outline";

export function AppBusiness({ manifest }: { manifest: Schemas["AppManifest"] }) {
  const lines = businessOutline(
    manifest,
    ({ page, app_page: slug, label }) =>
      label ?? PAGES.find(({ path }) => path === `/${page}`)?.label ?? manifest.pages.find((candidate) => candidate.slug === slug)?.title ?? "",
  );
  if (lines.length === 0) return null;
  return (
    <Section id="app-business" title="Business">
      <ul className="app-outline">
        {lines.map(({ label, text }) => (
          <li key={label} className="app-outline__line">
            <span className="app-outline__label">{label}</span>
            <span>{text}</span>
          </li>
        ))}
      </ul>
    </Section>
  );
}
