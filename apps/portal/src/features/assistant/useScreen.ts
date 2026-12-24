import { useRouter } from "@tanstack/react-router";
import type { Schemas } from "@flowfokus/api";
import { useOrganization } from "../../lib/organization";
import { isScreenPath } from "../../lib/validate";
import { useAssistantPanel } from "./panel";

export function useScreen(): () => { screen?: Schemas["AssistantScreen"] } {
  const { slug } = useOrganization();
  const { onPage, state } = useAssistantPanel();
  const router = useRouter();
  return () => {
    const { pathname } = router.state.location;
    const path = pathname.slice(slug.length + 1) || "/";
    const part = state.part?.path === pathname ? state.part.text : null;
    if (onPage || !isScreenPath(path)) return {};
    return { screen: { path, ...(part ? { part } : {}) } };
  };
}
