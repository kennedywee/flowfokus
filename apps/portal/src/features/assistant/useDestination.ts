import type { Schemas } from "@flowfokus/api";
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
