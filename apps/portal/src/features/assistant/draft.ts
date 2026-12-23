import type { Schemas } from "@flowfokus/api";
import { isChatId } from "../../lib/validate";

export interface DraftSearch {
  draft?: string;
}

export const draftKey = (chatId: string, { id }: Pick<Schemas["AssistantDestination"], "id">) => `${chatId}-${id}`;

export function parseDraftKey(value: unknown): { chatId: string; id: number } | null {
  const [chatId, id, ...rest] = typeof value === "string" ? value.split("-") : [];
  return isChatId(chatId) && isChatId(id) && rest.length === 0 ? { chatId, id: Number(id) } : null;
}

export const readDraftSearch = ({ draft }: Record<string, unknown>): DraftSearch =>
  typeof draft === "string" && parseDraftKey(draft) ? { draft } : {};
