import { useMatch } from "@tanstack/react-router";
import { useOrganization } from "../../lib/organization";
import type { PanelState } from "./panelStore";

export function useOpenPage(): { title: string | null; app: PanelState["app"] } {
  const { sidebar } = useOrganization();
  const match = useMatch({ from: "/$org/apps/$appSlug/$pageSlug", shouldThrow: false });
  const page = match?.loaderData;
  if (!match || !page?.ok || page.data.draft) return { title: null, app: null };
  // WHY: The app with the sidebar is the software itself, so its pages change through the shape and not through one app.
  const alone = sidebar?.app !== match.params.appSlug;
  return { title: page.data.title, app: alone ? { id: page.data.app_id, name: page.data.app_name } : null };
}
