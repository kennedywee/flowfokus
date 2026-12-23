import { createFileRoute } from "@tanstack/react-router";
import { ChatPage } from "../../../features/assistant/ChatPage";
import { type LoadedChat, loadChat } from "../../../features/assistant/load";
import { RecordDidNotLoad, RecordLoading, RecordLocked } from "../../../features/build/States";
import { useCan } from "../../../lib/organization";

export const Route = createFileRoute("/$org/assistant/$chatId")({
  validateSearch: (search: Record<string, unknown>): { page?: string } => (typeof search.page === "string" ? { page: search.page } : {}),
  loaderDeps: ({ search }) => ({ page: search.page }),
  loader: ({ params, deps }) => loadChat(params.org, params.chatId, deps.page),
  // WHY: The open chat continues from the messages it opened with, so a cached chat would hide newer ones.
  gcTime: 0,
  staticData: {
    section: "/$org/apps",
    crumb: (data) => {
      const loaded = data as LoadedChat | undefined;
      return loaded?.chat.ok ? loaded.chat.data.title : undefined;
    },
  },
  pendingComponent: () => <RecordLoading record="chat" />,
  component: ChatRoute,
});

function ChatRoute() {
  const { chat, preview } = Route.useLoaderData();
  if (!useCan()("settings:manage")) return <RecordLocked record="chat" />;
  if (!chat.ok) return <RecordDidNotLoad record="chat" error={chat.error} />;
  return <ChatPage key={chat.data.id} chat={chat.data} preview={preview} />;
}
