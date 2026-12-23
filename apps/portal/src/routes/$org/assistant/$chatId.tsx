import { createFileRoute, notFound } from "@tanstack/react-router";
import { AssistantChat } from "../../../features/assistant/AssistantPage";
import { isChatId } from "../../../lib/validate";

export const Route = createFileRoute("/$org/assistant/$chatId")({
  beforeLoad: ({ params }) => {
    if (!isChatId(params.chatId)) throw notFound();
  },
  component: ChatPage,
});

function ChatPage() {
  const { chatId } = Route.useParams();
  return <AssistantChat key={chatId} chatId={chatId} />;
}
