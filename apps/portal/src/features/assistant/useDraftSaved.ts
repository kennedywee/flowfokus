import { useSearch } from "@tanstack/react-router";
import { saveAssistantDraft } from "../../lib/assistant.functions";
import { useOrganization } from "../../lib/organization";
import { parseDraftKey } from "./draft";
import { useAssistantPanel } from "./panel";

export function useDraftSaved(): () => void {
  const { slug } = useOrganization();
  const { show } = useAssistantPanel();
  const draft = useSearch({ strict: false, select: (search) => search.draft });
  return () => {
    const saved = parseDraftKey(draft);
    if (!saved) return;
    show({ savedDraft: `${saved.chatId}-${saved.id}` });
    saveAssistantDraft({ data: { slug, chatId: saved.chatId, draftId: String(saved.id) } }).catch(() => undefined);
  };
}
