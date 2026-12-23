import { Link } from "@tanstack/react-router";
import type { Schemas } from "@flowfokus/api";
import { useOrganization } from "../../lib/organization";
import { Section } from "../members/Section";
import { outline } from "./outline";

export function AppOutline({ appId, objects, editable }: { appId: string; objects: Schemas["AppObject"][]; editable: boolean }) {
  const { slug } = useOrganization();
  return objects.map((object) => (
    <Section key={object.type} id={`app-object-${object.type}`} title={object.name}>
      <ul className="app-outline">
        {outline(object).map(({ part, label, text }) => {
          const line = (
            <>
              <span className="app-outline__label">{label}</span>
              <span>{text}</span>
            </>
          );
          return (
            <li key={part}>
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
    </Section>
  ));
}
