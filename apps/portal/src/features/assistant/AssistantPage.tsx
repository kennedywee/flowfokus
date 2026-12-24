import { useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import type { Permission, Schemas } from "@flowfokus/api";
import { Button, buttonVariants } from "@/components/ui/button";
import markUrl from "../../assets/flowfokus-mark.svg?url";
import { FormNotice } from "../../components/FormNotice";
import { getAssistant, getAssistantChat } from "../../lib/assistant.functions";
import { useOrganization } from "../../lib/organization";
import { hasAllPermissions, NEW_PRODUCT_PERMISSIONS, NEW_PROGRAM_PERMISSIONS } from "../../lib/topbar-actions";
import { ChatList } from "./ChatList";
import { Composer } from "./Composer";
import { Conversation } from "./Conversation";
import { Loaded } from "./Loaded";
import { NotConnected } from "./NewChat";
import { useAssistantPanel } from "./panel";
import { useDestination, usePreviewOpener } from "./useDestination";
import { useStartChat } from "./useStartChat";

const SUGGESTIONS: readonly { text: string; permissions: readonly Permission[] }[] = [
  { text: "How much did we sell this month?", permissions: ["purchases:read"] },
  { text: "Set up a weekly class", permissions: NEW_PROGRAM_PERMISSIONS },
  { text: "Add a monthly membership", permissions: NEW_PRODUCT_PERMISSIONS },
  { text: "Track lockers and who has each one", permissions: ["settings:manage"] },
  { text: "Make a waiver", permissions: ["settings:manage"] },
];

function Locked() {
  return (
    <div className="list-state" role="status">
      <p className="list-state__title">Your role cannot use the assistant.</p>
    </div>
  );
}

export function AssistantStart() {
  const { slug } = useOrganization();
  const { allowed } = useAssistantPanel();
  return (
    <div className="assistant-page">
      {allowed ? (
        <Loaded title="The assistant did not load" read={() => getAssistant({ data: { slug } })}>
          {(assistant) => (assistant.available ? <Start assistant={assistant} /> : <NotConnected />)}
        </Loaded>
      ) : (
        <Locked />
      )}
    </div>
  );
}

function Start({ assistant }: { assistant: Schemas["Assistant"] }) {
  const { slug, actor } = useOrganization();
  const navigate = useNavigate();
  const [suggested, setSuggested] = useState({ text: "", turn: 0 });
  const { send, pending, error } = useStartChat({
    onStarted: (chatId) => void navigate({ to: "/$org/assistant/$chatId", params: { org: slug, chatId } }),
  });
  return (
    <div className="assistant-start">
      <img src={markUrl} width={40} height={40} alt="" />
      <h1>What do you need, {actor.name.split(" ")[0]}?</h1>
      {error ? <FormNotice title="The chat did not start" error={error} /> : null}
      <Composer key={suggested.turn} start={suggested.text} placeholder="Message the assistant" disabled={pending} onSend={send} />
      <ul className="assistant-start__suggestions" aria-label="Suggestions">
        {SUGGESTIONS.filter(({ permissions }) => hasAllPermissions(actor.permissions, permissions)).map(({ text }) => (
          <li key={text}>
            <Button type="button" variant="secondary" size="compact" disabled={pending} onClick={() => setSuggested(({ turn }) => ({ text, turn: turn + 1 }))}>
              {text}
            </Button>
          </li>
        ))}
      </ul>
      <div className="assistant-start__chats">
        <ChatList assistant={assistant}>
          {(chatId, row) => (
            <Link to="/$org/assistant/$chatId" params={{ org: slug, chatId }} className="chat-link">
              {row}
            </Link>
          )}
        </ChatList>
      </div>
    </div>
  );
}

export function AssistantChat({ chatId }: { chatId: string }) {
  const { slug } = useOrganization();
  const { allowed, state } = useAssistantPanel();
  const openDestination = useDestination(chatId);
  const openPreview = usePreviewOpener(chatId);
  return (
    <div className="assistant-page" data-chat>
      {allowed ? (
        <Loaded title="The chat did not load" read={() => getAssistantChat({ data: { slug, chatId } })}>
          {(chat) => (
            <>
              <header className="assistant-page__head">
                <h1>{chat.title}</h1>
                <Link to="/$org/assistant" params={{ org: slug }} className={buttonVariants({ variant: "secondary", size: "compact" })}>
                  New chat
                </Link>
              </header>
              <Conversation chat={chat} opened={state.chatId === chatId ? state.opened : null} onOpen={openDestination} onPreview={openPreview} />
            </>
          )}
        </Loaded>
      ) : (
        <Locked />
      )}
    </div>
  );
}
