import type { Schemas } from "@flowfokus/api";
import { getAssistantChat } from "../../lib/assistant.functions";
import { parseDraftKey } from "./draft";

export async function loadDraft(slug: string, draft: string | undefined): Promise<Schemas["AssistantDestination"] | null> {
  const wanted = parseDraftKey(draft);
  if (!wanted) return null;
  const chat = await getAssistantChat({ data: { slug, chatId: wanted.chatId } });
  const destination = chat.ok ? chat.data.destination : null;
  return destination?.id === wanted.id ? destination : null;
}
