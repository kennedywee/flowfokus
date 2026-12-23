import type { Schemas } from "@flowfokus/api";
import { getApp, getAppPage } from "../../lib/app.functions";
import { getAssistantChat } from "../../lib/assistant.functions";
import type { Result } from "../../lib/result";
import { isChatId } from "../../lib/validate";

export interface Preview {
  app: Schemas["AppSummary"];
  pages: Schemas["AppPage"][];
  page: string;
  view: Result<Schemas["AppPageView"]>;
}

export interface LoadedChat {
  chat: Result<Schemas["AssistantChat"]>;
  preview: Result<Preview> | null;
}

async function loadPreview(slug: string, id: string, wanted: string | undefined): Promise<Result<Preview> | null> {
  const found = await getApp({ data: { slug, id } });
  if (!found.ok) return found;
  const { app, draft, live } = found.data;
  const pages = (draft ?? live)?.pages ?? [];
  const page = pages.find((candidate) => candidate.slug === wanted) ?? pages[0];
  if (!page) return null;
  const view = await getAppPage({ data: { slug, app: app.slug, page: page.slug, draft: draft !== null } });
  return { ok: true, data: { app, pages, page: page.slug, view } };
}

export async function loadChat(slug: string, chatId: string, page: string | undefined): Promise<LoadedChat> {
  if (!isChatId(chatId)) return { chat: { ok: false, error: { status: 404, code: "not_found", message: "Chat not found" } }, preview: null };
  const chat = await getAssistantChat({ data: { slug, chatId } });
  return { chat, preview: chat.ok && chat.data.app ? await loadPreview(slug, chat.data.app.id, page) : null };
}
