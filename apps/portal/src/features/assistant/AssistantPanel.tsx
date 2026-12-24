import { flushSync } from "react-dom";
import { Link } from "@tanstack/react-router";
import { Button, buttonVariants } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { getAssistant, getAssistantChat } from "../../lib/assistant.functions";
import { useOrganization } from "../../lib/organization";
import { Conversation } from "./Conversation";
import { Loaded } from "./Loaded";
import { NewChat } from "./NewChat";
import { useAssistantPanel } from "./panel";
import { useDestination, usePreviewOpener } from "./useDestination";

const TOGGLE_ID = "assistant-toggle";
const icon = { "aria-hidden": true, focusable: false } as const;

export function AssistantPanel() {
  const { slug } = useOrganization();
  const { state, show } = useAssistantPanel();
  const { open, chatId, opened, app, asking, turn } = state;
  if (!open) return null;

  function close() {
    flushSync(() => show({ open: false }));
    document.getElementById(TOGGLE_ID)?.focus();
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
        {chatId ? (
          <Link
            to="/$org/assistant/$chatId"
            params={{ org: slug, chatId }}
            className={buttonVariants({ variant: "ghost", size: "icon-compact" })}
            aria-label="Open the chat as a page"
            onClick={() => show({ open: false })}
          >
            <Icon name="openExternally" {...icon} />
          </Link>
        ) : null}
        {chatId || app || asking ? (
          <Button type="button" variant="ghost" size="icon-compact" aria-label="New chat" onClick={() => show({ chatId: null, app: null, asking: null })}>
            <Icon name="plus" {...icon} />
          </Button>
        ) : null}
        <Button type="button" variant="ghost" size="icon-compact" aria-label="Close the assistant" onClick={close}>
          <Icon name="close" {...icon} />
        </Button>
      </header>
      {chatId ? (
        <PanelChat key={`${chatId}/${turn}`} chatId={chatId} opened={opened} />
      ) : (
        <Loaded title="The assistant did not load" read={() => getAssistant({ data: { slug } })}>
          {(assistant) => <NewChat key={app?.id ?? asking} assistant={assistant} app={app} asking={asking} />}
        </Loaded>
      )}
    </aside>
  );
}

function PanelChat({ chatId, opened }: { chatId: string; opened: number | null }) {
  const { slug } = useOrganization();
  const openDestination = useDestination(chatId);
  const openPreview = usePreviewOpener(chatId);
  return (
    <Loaded title="The chat did not load" read={() => getAssistantChat({ data: { slug, chatId } })}>
      {(chat) => <Conversation chat={chat} opened={opened} onOpen={openDestination} onPreview={openPreview} />}
    </Loaded>
  );
}

export function AssistantButton({ modKey }: { modKey: string }) {
  const { allowed, onPage, state, show } = useAssistantPanel();
  if (!allowed || onPage || state.open) return null;
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            id={TOGGLE_ID}
            className="assistant-button"
            aria-label="Open the assistant"
            aria-keyshortcuts="Meta+I Control+I"
            onClick={() => show({ open: true })}
          />
        }
      >
        <Icon name="send" {...icon} />
      </TooltipTrigger>
      <TooltipContent side="left">
        Assistant <kbd className="kbd">{modKey}I</kbd>
      </TooltipContent>
    </Tooltip>
  );
}
