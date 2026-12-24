import { useNavigate } from "@tanstack/react-router";
import type { Schemas } from "@flowfokus/api";
import { useOrganization } from "../../lib/organization";
import { useAssistantPanel } from "./panel";
import { usePageOpener } from "./usePageOpener";

const COVERS_PAGE = "(max-width: 899.98px)";

export function useDestination(chatId: string) {
  const { show } = useAssistantPanel();
  const openPage = usePageOpener();
  return (destination: Schemas["AssistantDestination"]) => {
    show({ chatId, opened: destination.id, open: !window.matchMedia(COVERS_PAGE).matches });
    void openPage(chatId, destination);
  };
}

export function usePreviewOpener(chatId: string) {
  const { slug } = useOrganization();
  const { show } = useAssistantPanel();
  const navigate = useNavigate();
  return (changeId: string, page: string) => {
    show({ chatId, opened: null, open: !window.matchMedia(COVERS_PAGE).matches });
    void navigate({ to: "/$org/preview/$chatId/$changeId/$page", params: { org: slug, chatId, changeId, page } });
  };
}
