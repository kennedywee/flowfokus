import type { Schemas } from "@flowfokus/api";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { getAssistant, getAssistantChat } from "../../lib/assistant.functions";
import { useOrganization } from "../../lib/organization";
import { Conversation } from "./Conversation";
import { Loaded } from "./Loaded";
import { NewChat } from "./NewChat";
import { useAssistantPanel } from "./panel";
import { usePageOpener } from "./usePageOpener";

const COVERS_PAGE = "(max-width: 1279.98px)";
const TOGGLE_ID = "assistant-toggle";
const icon = { "aria-hidden": true, focusable: false } as const;

export function AssistantPanel() {
  const { slug } = useOrganization();
  const { state, show } = useAssistantPanel();
  const openPage = usePageOpener();
  const { open, chatId, opened, app } = state;
  if (!open) return null;

  function close() {
    show({ open: false });
    document.getElementById(TOGGLE_ID)?.focus();
  }
  function openDestination(chat: string, destination: Schemas["AssistantDestination"]) {
    show({ opened: destination.id, ...(window.matchMedia(COVERS_PAGE).matches ? { open: false } : {}) });
    void openPage(chat, destination);
  }

  return (
    <aside
      id="assistant"
      className="assistant"
      aria-label="Assistant"
      onKeyDown={(event) => {
        if (event.key === "Escape" && !event.nativeEvent.isComposing) close();
      }}
    >
      <header className="assistant__head">
        <h2>Assistant</h2>
        {chatId || app ? (
          <Button type="button" variant="ghost" size="icon-compact" aria-label="New chat" onClick={() => show({ chatId: null, app: null })}>
            <Icon name="plus" {...icon} />
          </Button>
        ) : null}
        <Button type="button" variant="ghost" size="icon-compact" aria-label="Close the assistant" onClick={close}>
          <Icon name="close" {...icon} />
        </Button>
      </header>
      {chatId ? (
        <Loaded key={chatId} title="The chat did not load" read={() => getAssistantChat({ data: { slug, chatId } })}>
          {(chat) => <Conversation chat={chat} opened={opened} onOpen={(destination) => openDestination(chatId, destination)} />}
        </Loaded>
      ) : (
        <Loaded title="The assistant did not load" read={() => getAssistant({ data: { slug } })}>
          {(assistant) => (
            <NewChat key={app?.id} assistant={assistant} app={app} onChat={(id, seen) => show({ chatId: id, opened: seen, app: null })} />
          )}
        </Loaded>
      )}
    </aside>
  );
}

export function AssistantToggle({ modKey }: { modKey: string }) {
  const { allowed, state, show } = useAssistantPanel();
  if (!allowed) return null;
  return (
    <button
      type="button"
      id={TOGGLE_ID}
      className="button button--secondary button--compact topbar__search topbar__assistant"
      aria-keyshortcuts="Meta+I Control+I"
      aria-controls="assistant"
      aria-expanded={state.open}
      onClick={() => show({ open: !state.open })}
    >
      <Icon name="send" {...icon} />
      <span className="topbar__assistant-label">Assistant</span>
      <kbd className="kbd">{modKey}I</kbd>
    </button>
  );
}
