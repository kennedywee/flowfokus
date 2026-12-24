import type { Schemas } from "@flowfokus/api";
import { FormNotice } from "../../components/FormNotice";
import { ChatList } from "./ChatList";
import { Composer } from "./Composer";
import { useAssistantPanel } from "./panel";
import type { PanelState } from "./panelStore";
import { useOpenPage } from "./useOpenPage";
import { useStartChat } from "./useStartChat";

export function NotConnected() {
  return (
    <p className="assistant__wait" role="status">
      The assistant is not connected yet.
    </p>
  );
}

export function NewChat({ assistant, app }: { assistant: Schemas["Assistant"] } & Pick<PanelState, "app">) {
  const { show } = useAssistantPanel();
  const page = useOpenPage();
  const { send, pending, error } = useStartChat({ app: app ?? page.app });
  if (!assistant.available) return <NotConnected />;
  return (
    <>
      <div className="assistant__chats">
        <ChatList assistant={assistant}>
          {(chatId, row) => (
            <button type="button" className="chat-link" onClick={() => show({ chatId, opened: null, app: null })}>
              {row}
            </button>
          )}
        </ChatList>
      </div>
      {error ? <FormNotice title="The chat did not start" error={error} /> : null}
      <Composer placeholder={app ? `Describe the change to ${app.name}` : page.title ? `What should change on ${page.title}?` : "What do you need?"} disabled={pending} onSend={send} />
    </>
  );
}
