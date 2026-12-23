import { Link } from "@tanstack/react-router";
import type { Schemas } from "@flowfokus/api";
import { useOrganization } from "../../lib/organization";
import { PAGES } from "../../lib/pages";
import { Section } from "../members/Section";
import { businessOutline, outline, type OutlineLine } from "./outline";

type Shown = { appId: string; editable: boolean };

export function AppOutline({ objects, ...shown }: Shown & { objects: Schemas["AppObject"][] }) {
  return objects.map((object) => (
    <Section key={object.type} id={`app-object-${object.type}`} title={object.name}>
      <Lines lines={outline(object)} {...shown} />
    </Section>
  ));
}

export function AppBusiness({ manifest, ...shown }: Shown & { manifest: Schemas["AppManifest"] }) {
  const lines = businessOutline(
    manifest,
    ({ page, app_page: slug, label }) =>
      label ?? PAGES.find(({ path }) => path === `/${page}`)?.label ?? manifest.pages.find((candidate) => candidate.slug === slug)?.title ?? "",
  );
  if (lines.length === 0) return null;
  return (
    <Section id="app-business" title="Business">
      <Lines lines={lines} {...shown} />
    </Section>
  );
}

function Lines({ lines, appId, editable }: Shown & { lines: OutlineLine[] }) {
  const { slug } = useOrganization();
  return (
    <ul className="app-outline">
      {lines.map(({ part, label, text }) => {
        const line = (
          <>
            <span className="app-outline__label">{label}</span>
            <span>{text}</span>
          </>
        );
        return (
          <li key={label}>
            {editable ? (
              <Link to="/$org/apps/$appId/draft/edit" params={{ org: slug, appId }} search={{ part }} className="app-outline__line">
                {line}
              </Link>
            ) : (
              <span className="app-outline__line">{line}</span>
            )}
          </li>
        );
      })}
    </ul>
  );
}
